import { signupRejected } from '../../../../shared/http/signup-rejected.error';
import type { IPlatformWhatsAppConnectionService } from '../../../whatsapp-connection/domain/services/i-platform-whatsapp-connection.service';
import type { IRestaurant } from '../entities/restaurant.entity';
import type { IRestaurantRepository } from '../repositories/restaurant.repository.interface';
import { signupPhoneVariants } from '../signup-phone';

/** specs/0361 REQ-7 — lojas do autocadastro por IP em 24 h (janela móvel, não o dia do calendário). */
export const SIGNUP_IP_LIMIT = 3;
export const SIGNUP_IP_WINDOW_MS = 24 * 60 * 60 * 1000;
/** specs/0361 REQ-7 — loja bloqueada pela plataforma há mais que isto libera o WhatsApp para outra loja. */
export const SIGNUP_PHONE_RELEASE_AFTER_MS = 90 * 24 * 60 * 60 * 1000;
/** IP que `getClientIp` devolve quando não sabe o IP: não entra no limite (barraria todo mundo junto). */
const UNKNOWN_IP = 'desconhecido';

export interface SignupAbuseCheckInput {
  ip: string;
  /** WhatsApp já normalizado (`normalizePhoneNumber`). */
  phone: string;
  /** Veio pelo `?revenda=` de um revendedor aprovado: não conta nem é barrado pelo limite por IP. */
  viaApprovedReseller: boolean;
}

/**
 * specs/0361 REQ-6/REQ-7 — travas do autocadastro de loja, na ordem: limite por IP (429), WhatsApp já usado por outra
 * loja (409) e "o número tem WhatsApp?" (400). A consulta ao WhatsApp é a última por ser a única que sai do servidor;
 * se ela não responder (sessão desconectada, erro, demora), o cadastro SEGUE e só fica no log.
 */
export class SignupAbuseGuard {
  constructor(
    private readonly restaurantRepository: Pick<IRestaurantRepository, 'countSignupsByIpSince' | 'findByPhones'>,
    private readonly platformWhatsApp?: Pick<IPlatformWhatsAppConnectionService, 'checkNumberOnWhatsApp'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async assertCanSignup(input: SignupAbuseCheckInput): Promise<void> {
    const now = this.now();

    if (!input.viaApprovedReseller && input.ip && input.ip !== UNKNOWN_IP) {
      const since = new Date(now.getTime() - SIGNUP_IP_WINDOW_MS);
      const count = await this.restaurantRepository.countSignupsByIpSince(input.ip, since);
      if (count >= SIGNUP_IP_LIMIT) {
        console.warn(`[signup-guard] limite de ${SIGNUP_IP_LIMIT} lojas em 24 h atingido para o IP ${input.ip}`);
        throw signupRejected('SIGNUP_IP_LIMIT');
      }
    }

    const sameWhatsApp = await this.restaurantRepository.findByPhones(signupPhoneVariants(input.phone));
    if (sameWhatsApp.some((restaurant) => !this.releasesPhone(restaurant, now))) {
      throw signupRejected('WHATSAPP_IN_USE');
    }

    if (!this.platformWhatsApp) return;
    let check: 'sim' | 'nao' | 'indisponivel';
    try {
      check = await this.platformWhatsApp.checkNumberOnWhatsApp(input.phone);
    } catch (error) {
      console.warn('[signup-guard] consulta do WhatsApp falhou:', error);
      check = 'indisponivel';
    }
    if (check === 'nao') throw signupRejected('WHATSAPP_NOT_FOUND');
    if (check === 'indisponivel') {
      console.warn(`[signup-guard] não deu para conferir se ${input.phone} tem WhatsApp; cadastro segue`);
    }
  }

  /** "Desativada há mais de 90 dias" = bloqueio manual da plataforma (`manualBlock`, specs/0362) com mais de 90 dias.
   * Fechada (`isActive: false`) ou bloqueada por dívida não conta: não têm data de desativação. */
  private releasesPhone(restaurant: IRestaurant, now: Date): boolean {
    const blockedAt = restaurant.manualBlock?.blockedAt;
    return !!blockedAt && now.getTime() - new Date(blockedAt).getTime() > SIGNUP_PHONE_RELEASE_AFTER_MS;
  }
}
