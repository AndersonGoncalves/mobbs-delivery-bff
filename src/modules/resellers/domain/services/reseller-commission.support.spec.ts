import type { ISubscriptionObligation } from '../../../platform-billing/domain/entities/subscription-obligation.entity';
import type { IResellerCommission, ResellerCommissionObligationKind } from '../entities/reseller-commission.entity';
import type { IResellerSupportAgreement } from '../entities/reseller-support-agreement.entity';
import type { IResellerClientRepository } from '../repositories/reseller-client.repository.interface';
import type { IResellerCommissionRepository } from '../repositories/reseller-commission.repository.interface';
import type { IResellerRepository } from '../repositories/reseller.repository.interface';
import type { IResellerSupportAgreementRepository } from '../repositories/reseller-support-agreement.repository.interface';
import { endOfReferenceMonth, ResellerCommissionService } from './reseller-commission.service';

/** Repositórios em memória com a mesma semântica dos Mongoose (status, contagem das 3 vagas, vínculo por data). */
function setup(options: { agreements?: Partial<IResellerSupportAgreement>[]; now?: Date } = {}) {
  const commissions: IResellerCommission[] = [];
  const agreements: IResellerSupportAgreement[] = (options.agreements ?? []).map((agreement, index) => ({
    id: `ag-${index + 1}`, resellerId: 'reseller-1', restaurantId: 'r-1', resellerClientId: 'client-1', rateBps: 4000,
    startedAt: new Date('2026-01-01T00:00:00Z'), startedBy: 'admin@x.com', ...agreement,
  }));
  let now = options.now ?? new Date('2026-12-17T12:00:00Z');

  const commissionRepository: IResellerCommissionRepository = {
    create: async (input) => {
      const commission: IResellerCommission = { id: `c-${commissions.length + 1}`, status: 'pendente', createdAt: now, ...input };
      commissions.push(commission);
      return commission;
    },
    findById: async (id) => commissions.find((c) => c.id === id) ?? null,
    findByObligationId: async (id) => commissions.find((c) => c.subscriptionObligationId === id) ?? null,
    countActiveByRestaurantAndKinds: async (restaurantId, kinds: ResellerCommissionObligationKind[]) =>
      commissions.filter((c) => c.restaurantId === restaurantId && kinds.includes(c.obligationKind) && c.status !== 'cancelada').length,
    listByReseller: async (resellerId) => commissions.filter((c) => c.resellerId === resellerId),
    markPaid: async (id, paidAt) => {
      const c = commissions.find((x) => x.id === id && x.status === 'pendente');
      if (!c) return null;
      Object.assign(c, { status: 'pago', paidAt });
      return c;
    },
    markCancelled: async (id, cancelledAt) => {
      const c = commissions.find((x) => x.id === id && x.status === 'pendente');
      if (!c) return null;
      Object.assign(c, { status: 'cancelada', cancelledAt });
      return c;
    },
    markObligationRefunded: async (id, obligationRefundedAt) => {
      const c = commissions.find((x) => x.id === id && x.status === 'pago');
      if (!c) return null;
      Object.assign(c, { obligationRefundedAt });
      return c;
    },
    reactivate: async (id, reactivatedAt) => {
      const c = commissions.find((x) => x.id === id && x.status === 'cancelada');
      if (!c) return null;
      Object.assign(c, { status: 'pendente', reactivatedAt, cancelledAt: undefined });
      return c;
    },
    recalculate: async (id, input) => {
      const c = commissions.find((x) => x.id === id && x.status === 'pendente');
      if (!c) return null;
      Object.assign(c, input);
      return c;
    },
  };
  const supportAgreementRepository = {
    findCoveringDate: async (restaurantId: string, date: Date) =>
      agreements.find((a) => a.restaurantId === restaurantId && a.startedAt <= date && (!a.endedAt || a.endedAt > date)) ?? null,
  } as unknown as IResellerSupportAgreementRepository;
  const resellerClientRepository = {
    findByRestaurantId: async () => ({ id: 'client-1', resellerId: 'reseller-1', restaurantId: 'r-1', origin: 'link', createdAt: new Date('2026-01-01') }),
  } as unknown as IResellerClientRepository;
  const resellerRepository = {
    findById: async () => ({ id: 'reseller-1', name: 'Ana', email: 'ana@x.com', phone: '1', code: 'ABC123', isActive: true, createdAt: new Date('2026-01-01') }),
  } as unknown as IResellerRepository;

  const service = new ResellerCommissionService({
    commissionRepository, resellerClientRepository, resellerRepository, supportAgreementRepository, now: () => now,
  });
  let seq = 0;
  const pay = async (overrides: Partial<ISubscriptionObligation> = {}) => {
    seq += 1;
    const obligation: ISubscriptionObligation = {
      id: `ob-${seq}`, restaurantId: 'r-1', kind: 'monthly', referenceMonth: '2026-02', tier: 'pro', settingsVersionId: 'v1',
      amountCents: 7990, status: 'paid', dueDate: new Date('2026-03-10'), createdAt: now, updatedAt: now, ...overrides,
    };
    await service.onObligationPaid(obligation);
    return obligation;
  };
  return { service, commissions, pay, setNow: (date: Date) => { now = date; } };
}

/** n-ésimo mês a partir de jan/2026 (`1` = `2026-01`, `13` = `2027-01`). */
function month(n: number): string {
  return `${2026 + Math.floor((n - 1) / 12)}-${String(((n - 1) % 12) + 1).padStart(2, '0')}`;
}

describe('ResellerCommissionService — suporte pelo revendedor (specs/0309)', () => {
  it('endOfReferenceMonth: último instante do mês em São Paulo', () => {
    expect(endOfReferenceMonth('2026-02', new Date()).toISOString()).toBe('2026-03-01T02:59:59.999Z');
    expect(endOfReferenceMonth('2026-12', new Date()).toISOString()).toBe('2027-01-01T02:59:59.999Z');
  });

  it('AC-5: com vínculo desde a adesão, 1ª, 2ª, 3ª, 4ª, 12ª e 30ª mensalidade rendem 40% (R$ 31,96)', async () => {
    const { pay, commissions } = setup({ agreements: [{ startedAt: new Date('2025-12-01T00:00:00Z') }] });
    for (let n = 1; n <= 30; n += 1) await pay({ referenceMonth: month(n) });

    expect(commissions).toHaveLength(30);
    for (const index of [0, 1, 2, 3, 11, 29]) {
      expect(commissions[index]).toMatchObject({ rule: 'suporte_mensal', rateBps: 4000, baseCents: 7990, commissionCents: 3196, supportAgreementId: 'ag-1' });
    }
  });

  it('AC-5: 1ª sem vínculo (100%), vínculo ligado antes da 2ª → 2ª e 3ª a 40%', async () => {
    const { pay, commissions } = setup({ agreements: [{ startedAt: new Date('2026-02-15T12:00:00Z') }] });
    await pay({ referenceMonth: '2026-01' });
    await pay({ referenceMonth: '2026-02' });
    await pay({ referenceMonth: '2026-03' });

    expect(commissions.map((c) => [c.rule, c.commissionCents])).toEqual([
      ['venda_mensal', 7990], ['suporte_mensal', 3196], ['suporte_mensal', 3196],
    ]);
  });

  it('AC-5: vínculo encerrado depois da 2ª → a 3ª volta a ser venda (100%)', async () => {
    const { pay, commissions } = setup({ agreements: [{ startedAt: new Date('2025-12-01T00:00:00Z'), endedAt: new Date('2026-03-10T12:00:00Z') }] });
    await pay({ referenceMonth: '2026-01' });
    await pay({ referenceMonth: '2026-02' });
    await pay({ referenceMonth: '2026-03' });

    expect(commissions.map((c) => [c.rule, c.commissionCents])).toEqual([
      ['suporte_mensal', 3196], ['suporte_mensal', 3196], ['venda_mensal', 7990],
    ]);
  });

  it('AC-6: 8 mensalidades sem vínculo (3 com comissão), vínculo ligado → 9ª rende 40%; anteriores intactas', async () => {
    const { pay, commissions } = setup({ agreements: [{ startedAt: new Date('2026-09-05T12:00:00Z') }] });
    for (let n = 1; n <= 8; n += 1) await pay({ referenceMonth: month(n) });
    expect(commissions.map((c) => c.rule)).toEqual(['venda_mensal', 'venda_mensal', 'venda_mensal']);

    await pay({ referenceMonth: '2026-09' });
    expect(commissions).toHaveLength(4);
    expect(commissions[3]).toMatchObject({ rule: 'suporte_mensal', commissionCents: 3196 });
    expect(commissions.slice(0, 3).every((c) => c.commissionCents === 7990)).toBe(true);
  });

  it('AC-7: anual Pro (R$ 799,00) com vínculo → R$ 319,60; sem vínculo → R$ 266,33', async () => {
    const withSupport = setup({ agreements: [{ startedAt: new Date('2026-01-01T00:00:00Z') }] });
    await withSupport.pay({ kind: 'annual-renewal', referenceMonth: undefined, amountCents: 79900 });
    expect(withSupport.commissions[0]).toMatchObject({ rule: 'suporte_anual', rateBps: 4000, commissionCents: 31960 });

    const withoutSupport = setup();
    await withoutSupport.pay({ kind: 'annual-renewal', referenceMonth: undefined, amountCents: 79900 });
    expect(withoutSupport.commissions[0]).toMatchObject({ rule: 'venda_anual', rateBps: 3333, commissionCents: 26633 });
  });

  it('AC-8: vínculo encerrado em 10/03 — abril não é suporte; fevereiro pago com atraso em 20/03 é 40%', async () => {
    const { pay, commissions, setNow } = setup({
      agreements: [{ startedAt: new Date('2025-10-01T00:00:00Z'), endedAt: new Date('2026-03-10T15:00:00Z') }],
    });
    for (let n = 1; n <= 4; n += 1) await pay({ referenceMonth: `2025-${String(n + 8).padStart(2, '0')}` }); // set–dez/2025 com vínculo
    await pay({ referenceMonth: '2026-04' });
    expect(commissions.filter((c) => c.referenceMonth === '2026-04')).toHaveLength(0); // já passou da 3ª, sem vínculo → nada

    setNow(new Date('2026-03-20T12:00:00Z'));
    await pay({ referenceMonth: '2026-02' });
    expect(commissions.find((c) => c.referenceMonth === '2026-02')).toMatchObject({ rule: 'suporte_mensal', commissionCents: 3196 });
  });

  it('AC-4: o percentual vem do vínculo (congelado) — vínculo antigo 40%, vínculo novo 35%', async () => {
    const { pay, commissions } = setup({
      agreements: [
        { startedAt: new Date('2025-12-01T00:00:00Z'), endedAt: new Date('2026-02-10T00:00:00Z'), rateBps: 4000 },
        { startedAt: new Date('2026-02-20T00:00:00Z'), rateBps: 3500 },
      ],
    });
    await pay({ referenceMonth: '2026-01' });
    await pay({ referenceMonth: '2026-02' });

    expect(commissions.map((c) => [c.rateBps, c.commissionCents])).toEqual([[4000, 3196], [3500, 2797]]);
  });

  it('AC-10: estorno parcial de R$ 39,95 recalcula a pendente (R$ 15,98); total cancela; paga só registra a data', async () => {
    const { service, pay, commissions } = setup({ agreements: [{ startedAt: new Date('2025-12-01T00:00:00Z') }] });
    const first = await pay({ referenceMonth: '2026-01' });
    await service.onObligationPartiallyRefunded(first, 3995);
    expect(commissions[0]).toMatchObject({ baseCents: 3995, commissionCents: 1598, status: 'pendente' });
    expect(commissions[0].recalculatedAt).toBeInstanceOf(Date);
    await service.onObligationPartiallyRefunded(first, 3995); // idempotente
    expect(commissions[0].commissionCents).toBe(1598);

    const second = await pay({ referenceMonth: '2026-02' });
    await service.onObligationRefunded(second);
    expect(commissions[1].status).toBe('cancelada');

    const third = await pay({ referenceMonth: '2026-03' });
    commissions[2].status = 'pago';
    await service.onObligationPartiallyRefunded(third, 1000);
    expect(commissions[2]).toMatchObject({ status: 'pago', commissionCents: 3196 });
    expect(commissions[2].obligationRefundedAt).toBeInstanceOf(Date);
  });

  it('AC-10: estorno parcial numa venda anual recalcula pelo 1/3', async () => {
    const { service, pay, commissions } = setup();
    const annual = await pay({ kind: 'annual-initial', referenceMonth: undefined, amountCents: 79900 });
    await service.onObligationPartiallyRefunded(annual, 19900);
    expect(commissions[0]).toMatchObject({ baseCents: 60000, commissionCents: 20000 });
  });

  it('AC-11: "Cobrar de novo" — fatura estornada e paga de novo reativa a mesma comissão, sem duplicar', async () => {
    const { service, pay, commissions } = setup({ agreements: [{ startedAt: new Date('2025-12-01T00:00:00Z') }] });
    const obligation = await pay({ referenceMonth: '2026-01' });
    await service.onObligationRefunded(obligation);
    expect(commissions[0].status).toBe('cancelada');

    await service.onObligationPaid(obligation);
    expect(commissions).toHaveLength(1);
    expect(commissions[0]).toMatchObject({ status: 'pendente', commissionCents: 3196 });
    expect(commissions[0].reactivatedAt).toBeInstanceOf(Date);
    expect(commissions[0].cancelledAt).toBeUndefined();
  });

  it('AC-9: fatura isenta (faixa Gratuita, R$ 0) não gera comissão nem ocupa vaga; a vencida nunca paga não chama o serviço', async () => {
    const { pay, commissions } = setup();
    await pay({ amountCents: 0, status: 'exempt' });
    await pay({ amountCents: 0 });
    expect(commissions).toHaveLength(0);
    for (let n = 1; n <= 3; n += 1) await pay({ referenceMonth: month(n) });
    expect(commissions.map((c) => c.rule)).toEqual(['venda_mensal', 'venda_mensal', 'venda_mensal']);
  });

  it('Q6: addon de totem e cobrança de diferença nunca geram comissão, mesmo com vínculo', async () => {
    const { pay, commissions } = setup({ agreements: [{ startedAt: new Date('2025-12-01T00:00:00Z') }] });
    await pay({ kind: 'totem-addon' as ISubscriptionObligation['kind'] });
    await pay({ kind: 'refund-difference' as ISubscriptionObligation['kind'] });
    expect(commissions).toHaveLength(0);
  });
});
