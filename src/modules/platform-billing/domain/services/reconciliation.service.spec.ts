import { localMidnight } from '../billing-calendar';
import type { ISubscriptionObligation } from '../entities/subscription-obligation.entity';
import { ReconciliationService } from './reconciliation.service';

function buildObligation(overrides: Partial<ISubscriptionObligation> = {}): ISubscriptionObligation {
  return {
    id: 'ob-1', restaurantId: 'r-1', kind: 'monthly', referenceMonth: '2026-10', tier: 'pro', settingsVersionId: 'v1',
    amountCents: 7990, status: 'pending', asaasChargeId: 'pay_1', dueDate: localMidnight(new Date('2026-11-10T12:00:00Z')),
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
}

function setup(options: { obligations: ISubscriptionObligation[]; observers?: unknown[]; events?: unknown[] }) {
  const obligationRepository = {
    findPendingForReconciliation: jest.fn().mockResolvedValue(options.obligations),
    findById: jest.fn().mockImplementation(async (id: string) => options.obligations.find((o) => o.id === id) ?? null),
    markPaid: jest.fn().mockImplementation(async (id, paidAt) => buildObligation({ id, status: 'paid', paidAt })),
    markOverdue: jest.fn().mockImplementation(async (id) => buildObligation({ id, status: 'overdue' })),
    markRefunded: jest.fn().mockImplementation(async (id) => buildObligation({ id, status: 'refunded' })),
    markPartiallyRefunded: jest.fn().mockImplementation(async (id, cents) => buildObligation({ id, status: 'partially_refunded', partialRefundCents: cents })),
    findByRestaurantId: jest.fn().mockResolvedValue(options.obligations),
  };
  const subscriptionEventRepository = {
    append: jest.fn().mockResolvedValue({ event: { id: 'ev-1' }, wasAlreadyRecorded: false }),
    listByObligation: jest.fn().mockResolvedValue(options.events ?? []),
  };
  const asaasClient = { getPayment: jest.fn() };
  const service = new ReconciliationService({ obligationRepository, subscriptionEventRepository, asaasClient, observers: options.observers ?? [] } as never);
  return { service, obligationRepository, subscriptionEventRepository, asaasClient };
}

describe('ReconciliationService.reconcile', () => {
  it('AC-16: pagamento confirmado durante indisponibilidade (webhook perdido) é recuperado e marca paid', async () => {
    const obligation = buildObligation({ status: 'pending' });
    const { service, obligationRepository, asaasClient } = setup({ obligations: [obligation] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'RECEIVED' });

    await service.reconcile(new Date('2026-11-12T00:00:00Z'));

    expect(asaasClient.getPayment).toHaveBeenCalledWith('pay_1');
    expect(obligationRepository.markPaid).toHaveBeenCalledWith('ob-1', new Date('2026-11-12T00:00:00Z'));
  });

  it('AC-16: duas vencidas e só uma paga — a não paga permanece sem mudança (sem marcar paid)', async () => {
    const unpaid = buildObligation({ id: 'ob-unpaid', status: 'overdue', asaasChargeId: 'pay_unpaid' });
    const paid = buildObligation({ id: 'ob-paid', status: 'pending', asaasChargeId: 'pay_paid' });
    const { service, obligationRepository, asaasClient } = setup({ obligations: [unpaid, paid] });
    asaasClient.getPayment.mockImplementation(async (chargeId: string) => ({
      id: chargeId,
      status: chargeId === 'pay_paid' ? 'CONFIRMED' : 'OVERDUE',
    }));

    await service.reconcile(new Date('2026-11-12T00:00:00Z'));

    expect(obligationRepository.markPaid).toHaveBeenCalledTimes(1);
    expect(obligationRepository.markPaid).toHaveBeenCalledWith('ob-paid', expect.any(Date));
    expect(obligationRepository.markPaid).not.toHaveBeenCalledWith('ob-unpaid', expect.anything());
  });

  it('AC-17: estorno total representa o saldo real, sem falsa quitação', async () => {
    const obligation = buildObligation({ status: 'paid' });
    const { service, obligationRepository, asaasClient } = setup({ obligations: [obligation] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'REFUNDED' });

    await service.reconcile(new Date('2026-11-12T00:00:00Z'));

    expect(obligationRepository.markRefunded).toHaveBeenCalledWith('ob-1');
  });

  // specs/0205-comissao-revendedor plan.md — observers notificados depois de markPaid/markRefunded.
  it('specs/0205: pagamento confirmado por reconciliação notifica os observers', async () => {
    const observer = { onObligationPaid: jest.fn().mockResolvedValue(undefined), onObligationRefunded: jest.fn() };
    const obligation = buildObligation({ status: 'pending' });
    const { service, asaasClient } = setup({ obligations: [obligation], observers: [observer] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'RECEIVED' });

    await service.reconcile(new Date('2026-11-12T00:00:00Z'));

    expect(observer.onObligationPaid).toHaveBeenCalledWith(expect.objectContaining({ id: 'ob-1' }));
  });

  it('specs/0205: estorno total identificado por reconciliação notifica os observers', async () => {
    const observer = { onObligationPaid: jest.fn(), onObligationRefunded: jest.fn().mockResolvedValue(undefined) };
    const obligation = buildObligation({ status: 'paid' });
    const { service, asaasClient } = setup({ obligations: [obligation], observers: [observer] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'REFUNDED' });

    await service.reconcile(new Date('2026-11-12T00:00:00Z'));

    expect(observer.onObligationRefunded).toHaveBeenCalledWith(expect.objectContaining({ id: 'ob-1' }));
  });

  it('specs/0255 AC-1: grava o primeiro "reconciled" da fatura', async () => {
    const obligation = buildObligation({ status: 'pending' });
    const { service, subscriptionEventRepository, asaasClient } = setup({ obligations: [obligation] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'PENDING' });

    await service.reconcile(new Date('2026-11-05T00:00:00Z'));

    expect(subscriptionEventRepository.append).toHaveBeenCalledWith(
      expect.objectContaining({ obligationId: 'ob-1', type: 'reconciled', payload: { status: 'PENDING' } }),
    );
  });

  it('specs/0255 AC-1: não grava de novo quando o status no Asaas não mudou (PENDING continua PENDING)', async () => {
    const obligation = buildObligation({ status: 'pending' });
    const events = [
      { id: 'ev-2', obligationId: 'ob-1', type: 'reconciled', payload: { status: 'PENDING' }, actor: 'system', createdAt: new Date() },
      { id: 'ev-1', obligationId: 'ob-1', type: 'issued', actor: 'system', createdAt: new Date() },
    ];
    const { service, subscriptionEventRepository, asaasClient, obligationRepository } = setup({ obligations: [obligation], events });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'PENDING' });

    await service.reconcile(new Date('2026-11-05T00:00:00Z'));

    expect(asaasClient.getPayment).toHaveBeenCalled();
    expect(subscriptionEventRepository.append).not.toHaveBeenCalled();
    expect(obligationRepository.markPaid).not.toHaveBeenCalled();
  });

  it('specs/0255 AC-1: grava quando o status muda (PENDING -> RECEIVED) e a baixa acontece', async () => {
    const obligation = buildObligation({ status: 'pending' });
    const events = [{ id: 'ev-2', obligationId: 'ob-1', type: 'reconciled', payload: { status: 'PENDING' }, actor: 'system', createdAt: new Date() }];
    const { service, subscriptionEventRepository, asaasClient, obligationRepository } = setup({ obligations: [obligation], events });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'RECEIVED' });

    await service.reconcile(new Date('2026-11-05T00:00:00Z'));

    expect(subscriptionEventRepository.append).toHaveBeenCalledWith(expect.objectContaining({ payload: { status: 'RECEIVED' } }));
    expect(obligationRepository.markPaid).toHaveBeenCalled();
  });

  it('specs/0255 AC-1: grava quando só o valor devolvido muda (estorno parcial com status RECEIVED)', async () => {
    const obligation = buildObligation({ status: 'paid' });
    const events = [{ id: 'ev-2', obligationId: 'ob-1', type: 'reconciled', payload: { status: 'RECEIVED' }, actor: 'system', createdAt: new Date() }];
    const { service, subscriptionEventRepository, asaasClient } = setup({ obligations: [obligation], events });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'RECEIVED', refundedValue: 10 });

    await service.reconcile(new Date('2026-11-05T00:00:00Z'));

    expect(subscriptionEventRepository.append).toHaveBeenCalledWith(expect.objectContaining({ payload: { status: 'RECEIVED', refundedValue: 10 } }));
  });

  it('REQ-26: reconciliação sob demanda de uma obligation específica (botão "Verificar pagamento")', async () => {
    const obligation = buildObligation({ id: 'ob-specific', status: 'pending' });
    const { service, obligationRepository, asaasClient } = setup({ obligations: [obligation] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_1', status: 'CONFIRMED' });

    await service.reconcile(new Date('2026-11-05T00:00:00Z'), { obligationId: 'ob-specific' });

    expect(obligationRepository.findPendingForReconciliation).not.toHaveBeenCalled();
    expect(obligationRepository.markPaid).toHaveBeenCalledWith('ob-specific', expect.any(Date));
  });

  it('obligation sem chargeId (nunca emitida) é ignorada, sem chamar o Asaas', async () => {
    const obligation = buildObligation({ asaasChargeId: undefined });
    const { service, asaasClient } = setup({ obligations: [obligation] });

    await service.reconcile(new Date('2026-11-05T00:00:00Z'));

    expect(asaasClient.getPayment).not.toHaveBeenCalled();
  });
});

// specs/0175 T058 — achado na homologação (28/11/2026, pastelaria): estorno parcial de R$ 100 ficava invisível.
describe('ReconciliationService — estorno parcial (T058)', () => {
  const annualPaid = (overrides: Partial<ISubscriptionObligation> = {}) =>
    buildObligation({ id: 'ob-annual', kind: 'annual-initial', referenceMonth: undefined, amountCents: 79900, status: 'paid', asaasChargeId: 'pay_9', ...overrides });

  it('fatura paga com parte devolvida vira partially_refunded com o valor devolvido (sem "despagar")', async () => {
    const { service, obligationRepository, asaasClient } = setup({ obligations: [annualPaid()] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_9', status: 'RECEIVED', refundedValue: 100 });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await service.reconcile(new Date('2026-11-28T18:00:00Z'), { obligationId: 'ob-annual' });

    expect(obligationRepository.markPartiallyRefunded).toHaveBeenCalledWith('ob-annual', 10000);
    expect(obligationRepository.markPaid).not.toHaveBeenCalled();
    expect(obligationRepository.markRefunded).not.toHaveBeenCalled();
  });

  it('estorno parcial já decidido ("Ciente"/"Cobrar a diferença") não volta a pedir decisão', async () => {
    const { service, obligationRepository, asaasClient } = setup({ obligations: [annualPaid({ partialRefundCents: 10000, partialRefundAcknowledgedCents: 10000 })] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_9', status: 'RECEIVED', refundedValue: 100 });

    await service.reconcile(new Date(), { obligationId: 'ob-annual' });

    expect(obligationRepository.markPartiallyRefunded).not.toHaveBeenCalled();
  });

  it('novo estorno depois da decisão (valor devolvido aumentou) pede decisão de novo', async () => {
    const { service, obligationRepository, asaasClient } = setup({ obligations: [annualPaid({ partialRefundCents: 10000, partialRefundAcknowledgedCents: 10000 })] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_9', status: 'RECEIVED', refundedValue: 150 });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await service.reconcile(new Date(), { obligationId: 'ob-annual' });

    expect(obligationRepository.markPartiallyRefunded).toHaveBeenCalledWith('ob-annual', 15000);
  });

  // specs/0309 REQ-15(b) / AC-10 — a comissão pendente do revendedor é recalculada pelo observer.
  it('specs/0309: estorno parcial avisa os observers com o valor devolvido; observer sem o método é ignorado', async () => {
    const observer = { onObligationPaid: jest.fn(), onObligationRefunded: jest.fn(), onObligationPartiallyRefunded: jest.fn() };
    const legacyObserver = { onObligationPaid: jest.fn(), onObligationRefunded: jest.fn() };
    const { service, asaasClient } = setup({ obligations: [annualPaid()], observers: [observer, legacyObserver] as never });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_9', status: 'RECEIVED', refundedValue: 100 });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await service.reconcile(new Date('2026-11-28T18:00:00Z'), { obligationId: 'ob-annual' });

    expect(observer.onObligationPartiallyRefunded).toHaveBeenCalledWith(expect.objectContaining({ id: 'ob-annual' }), 10000);
    expect(observer.onObligationRefunded).not.toHaveBeenCalled();
  });

  it('fatura já partially_refunded com o mesmo valor fica como está (não volta a "paga")', async () => {
    const { service, obligationRepository, asaasClient } = setup({ obligations: [annualPaid({ status: 'partially_refunded', partialRefundCents: 10000 })] });
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_9', status: 'RECEIVED', refundedValue: 100 });

    await service.reconcile(new Date(), { obligationId: 'ob-annual' });

    expect(obligationRepository.markPartiallyRefunded).not.toHaveBeenCalled();
    expect(obligationRepository.markPaid).not.toHaveBeenCalled();
  });

  it('"Reprocessar" de uma loja também revisa as faturas pagas dela (onde o estorno parcial aparece)', async () => {
    const { service, obligationRepository, asaasClient } = setup({ obligations: [] });
    obligationRepository.findByRestaurantId.mockResolvedValue([annualPaid()]);
    asaasClient.getPayment.mockResolvedValue({ id: 'pay_9', status: 'RECEIVED', refundedValue: 100 });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await service.reconcile(new Date(), { restaurantId: 'r-1' });

    expect(obligationRepository.markPartiallyRefunded).toHaveBeenCalledWith('ob-annual', 10000);
  });
});
