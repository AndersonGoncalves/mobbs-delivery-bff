import {
  buildUpgradeMessage,
  computeBillingTier,
  isBillingBlocked,
  isRestaurantBlocked,
  monthKeyOf,
  monthRange,
  priceCents,
  restaurantBlockReason,
  sumRevenueCents,
} from './billing';

// specs/0113-parametrizacao-faixas-cobranca — valores padrão (sem configuração salva ainda, AC-1).
describe('computeBillingTier (specs/0042 REQ-1/REQ-2)', () => {
  it('AC-2: passar de R$ 2.000,00 sobe pra Pro; até o limite continua gratuito', () => {
    expect(computeBillingTier(200000)).toBe('free');
    expect(computeBillingTier(200001)).toBe('pro');
  });

  it('acima de R$ 7.000,00 vira Premium', () => {
    expect(computeBillingTier(700000)).toBe('pro');
    expect(computeBillingTier(700001)).toBe('premium');
  });

  it('respeita limites customizados quando informados', () => {
    const settings = { freeLimitCents: 100000, proLimitCents: 300000, proMonthlyPriceCents: 5000, premiumMonthlyPriceCents: 9000, annualMultiplier: 10 };
    expect(computeBillingTier(100000, settings)).toBe('free');
    expect(computeBillingTier(100001, settings)).toBe('pro');
    expect(computeBillingTier(300001, settings)).toBe('premium');
  });
});

describe('sumRevenueCents (AC-1)', () => {
  it('soma só o que recebe, em centavos (os pedidos entregues de R$ 700 cada dão R$ 2.100)', () => {
    expect(sumRevenueCents([{ total: 700 }, { total: 700 }, { total: 700 }])).toBe(210000);
  });
});

describe('isBillingBlocked (REQ-7/REQ-8)', () => {
  // specs/0175-cobranca-assinatura-asaas REQ-27/AC-21 substitui a isenção antiga por faixa
  // corrente (0042 AC-8) — `status` agora só é escrito por `recomputeAccessStatus` a partir de
  // dívida real, nunca "por engano"; gratuito COM dívida real (ex. de uma competência paga
  // anterior) precisa continuar bloqueando.
  it('REQ-27/AC-21: restaurante no gratuito com status blocked (dívida real de competência anterior) fica bloqueado', () => {
    expect(isBillingBlocked({ referenceMonth: '2026-10', currentTier: 'free', notified75Percent: false, notifiedTierUpgrade: false, status: 'blocked', cycle: 'monthly' })).toBe(true);
  });

  it('restaurante em faixa paga com status blocked fica bloqueado; com status ok, não', () => {
    const base = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: false, notifiedTierUpgrade: false, cycle: 'monthly' as const };
    expect(isBillingBlocked({ ...base, status: 'blocked' })).toBe(true);
    expect(isBillingBlocked({ ...base, status: 'ok' })).toBe(false);
    expect(isBillingBlocked(undefined)).toBe(false);
  });
});

// specs/0362 REQ-2 — bloqueada por bloqueio manual OU dívida; o manual tem prioridade no motivo.
describe('restaurantBlockReason / isRestaurantBlocked (specs/0362)', () => {
  const base = { referenceMonth: '2026-12', currentTier: 'free' as const, notified75Percent: false, notifiedTierUpgrade: false, cycle: 'monthly' as const };
  const manualBlock = { blockedAt: new Date(), blockedBy: 'admin@x.com' };

  it('sem bloqueio manual e sem dívida: liberada', () => {
    expect(restaurantBlockReason({ billing: { ...base, status: 'ok' }, manualBlock: null })).toBeNull();
    expect(isRestaurantBlocked({})).toBe(false);
  });

  it('só dívida: motivo billing', () => {
    expect(restaurantBlockReason({ billing: { ...base, status: 'blocked' } })).toBe('billing');
  });

  it('bloqueio manual (com ou sem dívida): motivo manual', () => {
    expect(restaurantBlockReason({ billing: { ...base, status: 'ok' }, manualBlock })).toBe('manual');
    expect(restaurantBlockReason({ billing: { ...base, status: 'blocked' }, manualBlock })).toBe('manual');
    expect(isRestaurantBlocked({ manualBlock })).toBe(true);
  });
});

describe('mês de referência em Brasília (UTC-3)', () => {
  it('2026-10-01 02:00 UTC ainda é setembro em Brasília', () => {
    expect(monthKeyOf(new Date('2026-10-01T02:00:00Z'))).toBe('2026-09');
    expect(monthKeyOf(new Date('2026-10-01T04:00:00Z'))).toBe('2026-10');
  });

  it('o intervalo do mês começa às 03:00 UTC (meia-noite de Brasília)', () => {
    const { start, end } = monthRange('2026-10');
    expect(start.toISOString()).toBe('2026-10-01T03:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-01T03:00:00.000Z');
  });
});

describe('preços por ciclo (REQ-9)', () => {
  it('anual é 10× a mensal (2 meses grátis)', () => {
    expect(priceCents('pro', 'monthly')).toBe(7990);
    expect(priceCents('pro', 'annual')).toBe(79900);
    expect(priceCents('premium', 'annual')).toBe(119900);
  });

  it('AC-4: o comemorativo informa a mensalidade do plano novo', () => {
    expect(buildUpgradeMessage('pro')).toContain('R$ 79,90/mês');
  });
});
