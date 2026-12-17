import type { IReseller } from '../entities/reseller.entity';
import type { IResellerAuditEventRepository, ResellerAuditActor } from '../entities/reseller-audit-event.entity';
import type { IResellerProgramSettingsRepository } from '../entities/reseller-program-settings';
import type { IResellerSupportAgreement, SupportAgreementEndReason } from '../entities/reseller-support-agreement.entity';
import type { IResellerClientRepository } from '../repositories/reseller-client.repository.interface';
import type { IResellerRepository } from '../repositories/reseller.repository.interface';
import type { IResellerSupportAgreementRepository } from '../repositories/reseller-support-agreement.repository.interface';

/** specs/0309 Q12 — versão do texto do aditivo "Revendedor com suporte" (mesma constante na web). */
export const RESELLER_SUPPORT_ADDENDUM_VERSION = '2026-12-v1';

/** Recusa de regra de negócio (vira 409 no controller), com a mensagem para a tela. */
export class ResellerSupportError extends Error {}

/** specs/0309 REQ-4 — o que falta para o revendedor poder assumir o suporte de um cliente (vazio = habilitado). */
export function supportEnablementIssues(reseller: IReseller): string[] {
  const issues: string[] = [];
  if (!reseller.isActive) issues.push('Revendedor inativo');
  if (!reseller.supportAddendumAcceptedAt) issues.push('Aditivo de suporte não aceito');
  if (!reseller.supportContact?.whatsapp || !reseller.supportContact.businessHours) issues.push('Cadastre o WhatsApp e o horário de suporte');
  return issues;
}

/**
 * specs/0309 — liga/desliga o suporte pelo revendedor e grava a auditoria (REQ-3 a REQ-8, REQ-25). Usado pelos
 * controllers do painel da plataforma e do revendedor; o cálculo da comissão fica em `ResellerCommissionService`.
 */
export class ResellerSupportService {
  constructor(
    private readonly deps: {
      resellerRepository: IResellerRepository;
      resellerClientRepository: IResellerClientRepository;
      supportAgreementRepository: IResellerSupportAgreementRepository;
      programSettingsRepository: IResellerProgramSettingsRepository;
      auditRepository: IResellerAuditEventRepository;
      now?: () => Date;
    },
  ) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /** REQ-3/REQ-4/REQ-7. */
  async start(resellerId: string, restaurantId: string, adminEmail: string): Promise<IResellerSupportAgreement> {
    const reseller = await this.deps.resellerRepository.findById(resellerId);
    if (!reseller) throw new ResellerSupportError('Revendedor não encontrado');
    const issues = supportEnablementIssues(reseller);
    if (issues.length > 0) throw new ResellerSupportError(issues.join('; '));

    const client = await this.deps.resellerClientRepository.findByRestaurantId(restaurantId);
    if (!client || client.resellerId !== reseller.id) throw new ResellerSupportError('Restaurante não é cliente deste revendedor');
    if (await this.deps.supportAgreementRepository.findActiveByRestaurant(restaurantId)) {
      throw new ResellerSupportError('Este restaurante já tem suporte ativo pelo revendedor');
    }

    const { supportRateBps } = await this.deps.programSettingsRepository.get();
    const startedAt = this.now();
    const agreement = await this.deps.supportAgreementRepository.create({
      resellerId: reseller.id, restaurantId, resellerClientId: client.id, rateBps: supportRateBps, startedAt, startedBy: adminEmail,
    });
    await this.deps.auditRepository.create({
      resellerId: reseller.id, restaurantId, occurredAt: startedAt, actor: { kind: 'admin', email: adminEmail },
      action: 'support_agreement_started',
      changes: [{ field: 'suporte', from: 'plataforma', to: 'revendedor' }, { field: 'rateBps', from: null, to: supportRateBps }],
    });
    return agreement;
  }

  /** REQ-5. */
  async end(
    resellerId: string,
    restaurantId: string,
    input: { reason: SupportAgreementEndReason; note?: string },
    actor: ResellerAuditActor,
  ): Promise<IResellerSupportAgreement> {
    const active = await this.deps.supportAgreementRepository.findActiveByRestaurant(restaurantId);
    if (!active || active.resellerId !== resellerId) throw new ResellerSupportError('Este cliente não tem suporte ativo por este revendedor');
    return this.endAgreement(active, input, actor);
  }

  /** REQ-6 — inativar o revendedor devolve todos os clientes dele à plataforma. */
  async endAllForReseller(resellerId: string): Promise<number> {
    const actives = await this.deps.supportAgreementRepository.listActiveByReseller(resellerId);
    for (const agreement of actives) await this.endAgreement(agreement, { reason: 'revendedor_inativado' }, { kind: 'system' });
    return actives.length;
  }

  private async endAgreement(
    agreement: IResellerSupportAgreement,
    input: { reason: SupportAgreementEndReason; note?: string },
    actor: ResellerAuditActor,
  ): Promise<IResellerSupportAgreement> {
    const endedAt = this.now();
    const ended = await this.deps.supportAgreementRepository.end(agreement.id, {
      endedAt, endedBy: actor.email ?? 'sistema', endReason: input.reason, endNote: input.note,
    });
    if (!ended) throw new ResellerSupportError('O suporte deste cliente já tinha sido encerrado');
    await this.deps.auditRepository.create({
      resellerId: agreement.resellerId, restaurantId: agreement.restaurantId, occurredAt: endedAt, actor,
      action: 'support_agreement_ended',
      changes: [
        { field: 'suporte', from: 'revendedor', to: 'plataforma' },
        { field: 'motivo', from: null, to: input.note ? `${input.reason}: ${input.note}` : input.reason },
      ],
    });
    return ended;
  }

  /** REQ-1/REQ-25. */
  async updateContact(resellerId: string, contact: { whatsapp: string; email?: string; businessHours: string }): Promise<IReseller> {
    const before = await this.deps.resellerRepository.findById(resellerId);
    if (!before) throw new ResellerSupportError('Revendedor não encontrado');
    const updated = await this.deps.resellerRepository.updateSupportContact(resellerId, contact);
    if (!updated) throw new ResellerSupportError('Revendedor não encontrado');
    const changes = (['whatsapp', 'email', 'businessHours'] as const)
      .map((field) => ({ field, from: before.supportContact?.[field] ?? null, to: contact[field] ?? null }))
      .filter((change) => change.from !== change.to);
    if (changes.length > 0) {
      await this.deps.auditRepository.create({
        resellerId, occurredAt: this.now(), actor: { kind: 'reseller', email: before.email }, action: 'support_contact_changed', changes,
      });
    }
    return updated;
  }

  /** REQ-2/REQ-25. */
  async acceptAddendum(resellerId: string, version: string): Promise<IReseller> {
    if (version !== RESELLER_SUPPORT_ADDENDUM_VERSION) {
      throw new ResellerSupportError('O texto do aditivo mudou — recarregue a página e leia a versão atual');
    }
    const acceptedAt = this.now();
    const updated = await this.deps.resellerRepository.acceptSupportAddendum(resellerId, acceptedAt, version);
    if (!updated) throw new ResellerSupportError('Revendedor não encontrado');
    await this.deps.auditRepository.create({
      resellerId, occurredAt: acceptedAt, actor: { kind: 'reseller', email: updated.email }, action: 'support_addendum_accepted',
      changes: [{ field: 'aditivo', from: null, to: version }],
    });
    return updated;
  }

  /** REQ-8/REQ-25 — vale só para vínculos ligados depois (os existentes têm o `rateBps` congelado). */
  async updateProgramRate(supportRateBps: number, adminEmail: string): Promise<{ supportRateBps: number }> {
    const before = await this.deps.programSettingsRepository.get();
    const updated = await this.deps.programSettingsRepository.update({ supportRateBps });
    if (before.supportRateBps !== supportRateBps) {
      await this.deps.auditRepository.create({
        occurredAt: this.now(), actor: { kind: 'admin', email: adminEmail }, action: 'program_rate_changed',
        changes: [{ field: 'supportRateBps', from: before.supportRateBps, to: supportRateBps }],
      });
    }
    return updated;
  }
}
