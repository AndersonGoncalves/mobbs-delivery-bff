import { IReferral, ReferralQualificationReason } from '../entities/referral.entity';
import { IReferralRepository } from '../repositories/referral.repository.interface';

/** specs/0361 REQ-17 — regra (b): dias desde o cadastro e pedidos entregues feitos pelo próprio cliente pelo app/cardápio
 * (não lançados pela loja nem vindos de marketplace), de clientes que não são o indicador. */
export const REFERRAL_MIN_DAYS = 30;
export const REFERRAL_MIN_DELIVERED_ORDERS = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

/** specs/0361 REQ-17 — o que a conferência precisa saber da loja indicada. */
export interface ReferredRestaurantActivity {
  exists: boolean;
  /** Loja sem bloqueio (nem manual da plataforma, nem por cobrança). */
  active: boolean;
  /** Primeira mensalidade (ou anuidade) paga, com valor > 0. `null` = nenhuma paga ainda. */
  firstPaidFeeAt: Date | null;
  /** Pedidos `entregue` feitos pelo próprio cliente logado (`countsForReferralQualification`: sem PDV, retaguarda,
   * mesa/comanda, totem nem marketplace) cujo cliente não é quem indicou. */
  deliveredOrders: number;
  /** Clientes diferentes nesses pedidos (só informativo no painel). */
  distinctCustomers: number;
  /** WhatsApp da loja e e-mails dos donos, para o alerta de coincidência com quem indicou. */
  contact: { phone?: string; emails: string[] };
}

/** Porta implementada em `infra/` (pedidos, cobrança e cadastro da loja vivem em outros módulos). */
export interface IReferredRestaurantActivitySource {
  get(restaurantId: string, referrerCustomerId: string): Promise<ReferredRestaurantActivity>;
}

export interface ReferralQualificationResult {
  qualifies: boolean;
  reason?: ReferralQualificationReason;
  daysSinceSignup: number;
}

export function daysSince(from: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / DAY_MS));
}

/**
 * specs/0361 REQ-17 — a indicação passa a "a pagar" quando a loja indicada cumpre UM dos dois (o que vier primeiro):
 * (a) a primeira mensalidade paga; (b) 30 dias desde o cadastro, ativa, com pelo menos 10 pedidos entregues de
 * clientes diferentes do indicador.
 */
export function evaluateReferralQualification(referral: Pick<IReferral, 'createdAt'>, activity: ReferredRestaurantActivity, now: Date): ReferralQualificationResult {
  const daysSinceSignup = daysSince(referral.createdAt, now);
  if (!activity.exists) return { qualifies: false, daysSinceSignup };
  if (activity.firstPaidFeeAt) return { qualifies: true, reason: 'mensalidade', daysSinceSignup };
  if (daysSinceSignup >= REFERRAL_MIN_DAYS && activity.active && activity.deliveredOrders >= REFERRAL_MIN_DELIVERED_ORDERS) {
    return { qualifies: true, reason: 'pedidos', daysSinceSignup };
  }
  return { qualifies: false, daysSinceSignup };
}

/** Só dígitos, sem o DDI 55 (o cliente do app e a loja gravam o telefone de jeitos diferentes). */
export function normalizePhoneForComparison(phone: string | undefined | null): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
}

/** specs/0361 REQ-17 — o painel avisa quando o WhatsApp ou o e-mail da loja coincidem com os de quem indicou. */
export function findReferrerCoincidences(
  referrer: { phone?: string | null; email?: string | null },
  contact: ReferredRestaurantActivity['contact'],
): ('whatsapp' | 'email')[] {
  const found: ('whatsapp' | 'email')[] = [];
  const referrerPhone = normalizePhoneForComparison(referrer.phone);
  if (referrerPhone.length >= 10 && referrerPhone === normalizePhoneForComparison(contact.phone)) found.push('whatsapp');
  const referrerEmail = referrer.email?.trim().toLowerCase();
  if (referrerEmail && contact.emails.some((email) => email.trim().toLowerCase() === referrerEmail)) found.push('email');
  return found;
}

/**
 * specs/0361 REQ-17 — conferência periódica (worker próprio a cada 5 min, `main.ts`): toda indicação `aguardando`
 * cuja loja já cumpre a regra passa a `pendente` (a pagar). Erro numa indicação não impede as outras.
 */
export class ReferralQualificationService {
  constructor(
    private readonly referralRepository: IReferralRepository,
    private readonly activitySource: IReferredRestaurantActivitySource,
  ) {}

  async run(now: Date = new Date()): Promise<string[]> {
    const qualified: string[] = [];
    const awaiting = await this.referralRepository.listAwaiting();
    for (const referral of awaiting) {
      try {
        const activity = await this.activitySource.get(referral.referredRestaurantId, referral.referrerCustomerId);
        const result = evaluateReferralQualification(referral, activity, now);
        if (!result.qualifies || !result.reason) continue;
        const updated = await this.referralRepository.markQualified(referral.id, now, result.reason);
        if (updated) qualified.push(referral.id);
      } catch (error) {
        console.error(`[referral-qualification] erro ao conferir a indicação ${referral.id}:`, error);
      }
    }
    return qualified;
  }
}
