import type { Request, Response, Server } from 'restify';
import { localMidnight } from '../domain/billing-calendar';
import type { ISubscriptionObligation } from '../domain/entities/subscription-obligation.entity';
import { PlatformBillingWebhookController } from './platform-billing-webhook.controller';

type FakeRequest = Partial<Pick<Request, 'params' | 'body'>> & { header?: (name: string) => string | undefined };
type FakeResponse = Pick<Response, 'json' | 'send'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildApp() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = { post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; } };
  return { application: application as unknown as Server, routes };
}

function buildReq(token: string | undefined, body: unknown): FakeRequest {
  return { body, header: (name: string) => (name === 'asaas-access-token' ? token : undefined) };
}

function buildObligation(overrides: Partial<ISubscriptionObligation> = {}): ISubscriptionObligation {
  return {
    id: 'ob-1', restaurantId: 'r-1', kind: 'monthly', referenceMonth: '2026-10', tier: 'pro', settingsVersionId: 'v1',
    amountCents: 7990, status: 'pending', asaasChargeId: 'pay_1', dueDate: localMidnight(new Date('2026-11-10T12:00:00Z')),
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
}

// specs/0361 REQ-16 — por padrão o Asaas "concorda" com o último aviso recebido (status do evento, valor e
// referência da fatura); `asaasPayment` simula a divergência.
const ASAAS_STATUS_BY_EVENT: Record<string, string> = {
  PAYMENT_CONFIRMED: 'CONFIRMED', PAYMENT_RECEIVED: 'RECEIVED', PAYMENT_REFUNDED: 'REFUNDED', PAYMENT_OVERDUE: 'OVERDUE',
};

function setup(overrides: {
  obligation?: ISubscriptionObligation | null; wasAlreadyRecorded?: boolean; observers?: unknown[]; reconciliationService?: unknown;
  asaasPayment?: Record<string, unknown>; asaasError?: Error;
} = {}) {
  const stored = { current: overrides.obligation === undefined ? buildObligation() : overrides.obligation };
  const obligationRepository = {
    findById: jest.fn().mockImplementation(async () => stored.current),
    markPaid: jest.fn().mockImplementation(async (_id, paidAt) => { stored.current = { ...stored.current!, status: 'paid', paidAt }; return stored.current; }),
    markRefunded: jest.fn().mockImplementation(async () => { stored.current = { ...stored.current!, status: 'refunded' }; return stored.current; }),
    markOverdue: jest.fn().mockImplementation(async () => { stored.current = { ...stored.current!, status: 'overdue' }; return stored.current; }),
  };
  const subscriptionEventRepository = {
    append: jest.fn().mockResolvedValue({ event: { id: 'ev-1' }, wasAlreadyRecorded: overrides.wasAlreadyRecorded ?? false }),
  };
  const platformBillingCycleService = { recomputeAndPersist: jest.fn().mockResolvedValue(undefined) };
  const asaasClient = {
    getPayment: jest.fn().mockImplementation(async (id: string) => {
      if (overrides.asaasError) throw overrides.asaasError;
      const lastEvent = (subscriptionEventRepository.append.mock.calls.at(-1)?.[0] as { payload: { event: string } }).payload.event;
      const obligation = stored.current!;
      return { id, status: ASAAS_STATUS_BY_EVENT[lastEvent], value: obligation.amountCents / 100, externalReference: obligation.id, ...overrides.asaasPayment };
    }),
  };
  const { application, routes } = buildApp();
  new PlatformBillingWebhookController({
    obligationRepository, subscriptionEventRepository, platformBillingCycleService, webhookToken: 'webhook-token-1', asaasClient,
    observers: overrides.observers ?? [],
    reconciliationService: overrides.reconciliationService,
  } as never).initializeRoutes(application);
  return { routes, obligationRepository, subscriptionEventRepository, platformBillingCycleService, asaasClient };
}

describe('PlatformBillingWebhookController (specs/0175-cobranca-assinatura-asaas)', () => {
  it('PAYMENT_CONFIRMED com token válido marca a obligation como paga e recalcula o acesso', async () => {
    const { routes, obligationRepository, platformBillingCycleService } = setup();
    const json = jest.fn();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json, send: jest.fn() },
    );

    expect(obligationRepository.markPaid).toHaveBeenCalledWith('ob-1', expect.any(Date));
    expect(platformBillingCycleService.recomputeAndPersist).toHaveBeenCalledWith('r-1', expect.any(Date));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ obligationId: 'ob-1', status: 'paid' }));
  });

  it('AC-15: token inválido é 401', async () => {
    const { routes } = setup();

    await expect(
      routes['POST /webhooks/platform-billing'].at(-1)!(
        buildReq('token-errado', { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
        { json: jest.fn(), send: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it('AC-15: referência (obligationId) desconhecida é 200 no-op, nunca libera nada', async () => {
    const { routes, obligationRepository } = setup({ obligation: null });
    const send = jest.fn();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_CONFIRMED', payment: { externalReference: 'ob-desconhecida' } }),
      { json: jest.fn(), send },
    );

    expect(send).toHaveBeenCalledWith(200);
    expect(obligationRepository.markPaid).not.toHaveBeenCalled();
  });

  it('AC-15: evento duplicado (mesmo asaasEventId) não reaplica a baixa', async () => {
    const paidObligation = buildObligation({ status: 'paid' });
    const { routes, obligationRepository } = setup({ obligation: paidObligation, wasAlreadyRecorded: true });
    const json = jest.fn();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { id: 'evt_1', event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json, send: jest.fn() },
    );

    expect(obligationRepository.markPaid).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, { obligationId: 'ob-1', status: 'paid' });
  });

  it('evento sem relação com pagamento confirmado/estornado/vencido não muda o status', async () => {
    const { routes, obligationRepository } = setup();
    const json = jest.fn();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_CREATED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json, send: jest.fn() },
    );

    expect(obligationRepository.markPaid).not.toHaveBeenCalled();
    expect(obligationRepository.markOverdue).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'pending' }));
  });

  // Achado de auditoria (06/11/2026) — o Asaas não garante ordem de entrega de webhook: um
  // PAYMENT_OVERDUE chegando depois de um PAYMENT_CONFIRMED/RECEIVED já processado não pode
  // rebaixar quem já pagou.
  it('PAYMENT_OVERDUE chegando depois de uma obligation já paga não rebaixa o status', async () => {
    const paidObligation = buildObligation({ status: 'paid' });
    const { routes, obligationRepository, platformBillingCycleService } = setup({ obligation: paidObligation });
    const json = jest.fn();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_OVERDUE', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json, send: jest.fn() },
    );

    expect(obligationRepository.markOverdue).not.toHaveBeenCalled();
    expect(platformBillingCycleService.recomputeAndPersist).toHaveBeenCalledWith('r-1', expect.any(Date));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ obligationId: 'ob-1', status: 'paid' }));
  });

  it('PAYMENT_OVERDUE numa obligation pendente marca como overdue normalmente', async () => {
    const { routes, obligationRepository } = setup();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_OVERDUE', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json: jest.fn(), send: jest.fn() },
    );

    expect(obligationRepository.markOverdue).toHaveBeenCalledWith('ob-1');
  });

  it('PAYMENT_REFUNDED marca a obligation como refunded', async () => {
    const { routes, obligationRepository } = setup();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_REFUNDED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json: jest.fn(), send: jest.fn() },
    );

    expect(obligationRepository.markRefunded).toHaveBeenCalledWith('ob-1');
  });

  // Achado de auditoria (06/11/2026) — reenvio do evento (asaasEventId diferente, passa pela
  // dedup) numa obligation já estornada não pode reprocessar o estorno nem renotificar observers.
  it('PAYMENT_REFUNDED reenviado numa obligation já estornada não reprocessa nem renotifica observers', async () => {
    const refundedObligation = buildObligation({ status: 'refunded' });
    const observer = { onObligationPaid: jest.fn(), onObligationRefunded: jest.fn() };
    const { routes, obligationRepository } = setup({ obligation: refundedObligation, observers: [observer] });
    const json = jest.fn();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { id: 'evt_2', event: 'PAYMENT_REFUNDED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json, send: jest.fn() },
    );

    expect(obligationRepository.markRefunded).not.toHaveBeenCalled();
    expect(observer.onObligationRefunded).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ obligationId: 'ob-1', status: 'refunded' }));
  });

  // specs/0205-comissao-revendedor plan.md — observers (hoje, `resellers`) notificados depois de
  // markPaid/markRefunded, sem que este módulo precise conhecer quem os implementa.
  it('specs/0205: PAYMENT_CONFIRMED notifica os observers com a obligation paga', async () => {
    const observer = { onObligationPaid: jest.fn().mockResolvedValue(undefined), onObligationRefunded: jest.fn() };
    const { routes } = setup({ observers: [observer] });

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json: jest.fn(), send: jest.fn() },
    );

    expect(observer.onObligationPaid).toHaveBeenCalledWith(expect.objectContaining({ id: 'ob-1' }));
    expect(observer.onObligationRefunded).not.toHaveBeenCalled();
  });

  it('specs/0205: PAYMENT_REFUNDED notifica os observers com a obligation estornada', async () => {
    const observer = { onObligationPaid: jest.fn(), onObligationRefunded: jest.fn().mockResolvedValue(undefined) };
    const { routes } = setup({ observers: [observer] });

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_REFUNDED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json: jest.fn(), send: jest.fn() },
    );

    expect(observer.onObligationRefunded).toHaveBeenCalledWith(expect.objectContaining({ id: 'ob-1' }));
    expect(observer.onObligationPaid).not.toHaveBeenCalled();
  });

  it('sem externalReference no payload é 200 no-op', async () => {
    const { routes, obligationRepository } = setup();
    const send = jest.fn();

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_CONFIRMED', payment: {} }),
      { json: jest.fn(), send },
    );

    expect(send).toHaveBeenCalledWith(200);
    expect(obligationRepository.markPaid).not.toHaveBeenCalled();
  });

  describe('specs/0175 REQ-23 (opção C) — aviso de cobrança que não é a atual', () => {
    const H = "POST /webhooks/platform-billing";

    it('AC-17b: PAYMENT_REFUNDED atrasado da cobrança estornada antiga não estorna de novo a fatura reaberta', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { routes, obligationRepository, platformBillingCycleService } = setup({
        obligation: buildObligation({ status: 'pending', asaasChargeId: 'pay_novo', refundedChargeIds: ['pay_antigo'] }),
      });
      const json = jest.fn();

      await routes[H].at(-1)!(buildReq('webhook-token-1', { id: 'evt_9', event: 'PAYMENT_REFUNDED', payment: { id: 'pay_antigo', externalReference: 'ob-1' } }), { json, send: jest.fn() });

      expect(obligationRepository.markRefunded).not.toHaveBeenCalled();
      expect(platformBillingCycleService.recomputeAndPersist).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ ignored: true }));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('não é a cobrança atual'));
      warn.mockRestore();
    });

    it('AC-17b: pagamento da cobrança NOVA da fatura reaberta é baixado normalmente', async () => {
      const { routes, obligationRepository } = setup({
        obligation: buildObligation({ status: 'pending', asaasChargeId: 'pay_novo', refundedChargeIds: ['pay_antigo'] }),
      });

      await routes[H].at(-1)!(buildReq('webhook-token-1', { id: 'evt_10', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_novo', externalReference: 'ob-1' } }), { json: jest.fn(), send: jest.fn() });

      expect(obligationRepository.markPaid).toHaveBeenCalledWith('ob-1', expect.any(Date));
    });

    it('AC-17b: fatura reaberta ainda sem cobrança nova (awaiting_issue) ignora aviso da cobrança estornada', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { routes, obligationRepository } = setup({
        obligation: buildObligation({ status: 'awaiting_issue', asaasChargeId: undefined, refundedChargeIds: ['pay_antigo'] }),
      });

      await routes[H].at(-1)!(buildReq('webhook-token-1', { id: 'evt_11', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_antigo', externalReference: 'ob-1' } }), { json: jest.fn(), send: jest.fn() });

      expect(obligationRepository.markPaid).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  // specs/0175 T058 — estorno parcial: o valor devolvido vem da reconciliação (consulta ao Asaas).
  it('T058: PAYMENT_PARTIALLY_REFUNDED reconcilia a fatura (sem marcar estorno total nem vencimento)', async () => {
    const reconciliationService = { reconcile: jest.fn().mockResolvedValue(undefined) };
    const { routes, obligationRepository, platformBillingCycleService } = setup({ obligation: buildObligation({ status: 'paid' }), reconciliationService });

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_PARTIALLY_REFUNDED', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json: jest.fn(), send: jest.fn() },
    );

    expect(reconciliationService.reconcile).toHaveBeenCalledWith(expect.any(Date), { obligationId: 'ob-1' });
    expect(obligationRepository.markRefunded).not.toHaveBeenCalled();
    expect(obligationRepository.markOverdue).not.toHaveBeenCalled();
    expect(platformBillingCycleService.recomputeAndPersist).toHaveBeenCalledWith('r-1', expect.any(Date));
  });

  it('T058: PAYMENT_OVERDUE atrasado não rebaixa fatura estornada parcialmente (foi paga)', async () => {
    const { routes, obligationRepository } = setup({ obligation: buildObligation({ status: 'partially_refunded' }) });

    await routes['POST /webhooks/platform-billing'].at(-1)!(
      buildReq('webhook-token-1', { event: 'PAYMENT_OVERDUE', payment: { id: 'pay_1', externalReference: 'ob-1' } }),
      { json: jest.fn(), send: jest.fn() },
    );

    expect(obligationRepository.markOverdue).not.toHaveBeenCalled();
  });

  // specs/0361 REQ-16/AC-13 — o corpo do aviso sozinho nunca marca a fatura como paga.
  describe('specs/0361 AC-13 — confere o pagamento no Asaas', () => {
    const H = 'POST /webhooks/platform-billing';
    const confirmed = { event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_1', externalReference: 'ob-1' } };

    it('sem payment.id → fatura continua em aberto e o Asaas nem é consultado', async () => {
      const { routes, obligationRepository, asaasClient, platformBillingCycleService } = setup();
      const json = jest.fn();

      await routes[H].at(-1)!(buildReq('webhook-token-1', { event: 'PAYMENT_CONFIRMED', payment: { externalReference: 'ob-1' } }), { json, send: jest.fn() });

      expect(asaasClient.getPayment).not.toHaveBeenCalled();
      expect(obligationRepository.markPaid).not.toHaveBeenCalled();
      expect(platformBillingCycleService.recomputeAndPersist).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'pending', ignored: true }));
    });

    it.each([
      ['status ainda pendente', { status: 'PENDING' }],
      ['externalReference de outra fatura', { externalReference: 'ob-2' }],
      ['valor menor que a fatura', { value: 1 }],
      ['id diferente', { id: 'pay_outro' }],
    ])('Asaas não confirma (%s) → fatura continua em aberto', async (_label, asaasPayment) => {
      const errorSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { routes, obligationRepository, asaasClient } = setup({ asaasPayment });
      const json = jest.fn();

      await routes[H].at(-1)!(buildReq('webhook-token-1', confirmed), { json, send: jest.fn() });

      expect(asaasClient.getPayment).toHaveBeenCalledWith('pay_1');
      expect(obligationRepository.markPaid).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'pending', ignored: true }));
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('Asaas fora do ar → não marca (fica para a reconciliação) e responde 200', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { routes, obligationRepository } = setup({ asaasError: new Error('timeout') });
      const json = jest.fn();

      await routes[H].at(-1)!(buildReq('webhook-token-1', confirmed), { json, send: jest.fn() });

      expect(obligationRepository.markPaid).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ ignored: true }));
      errorSpy.mockRestore();
    });

    it('estorno que o Asaas não mostra como REFUNDED não estorna a fatura paga', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { routes, obligationRepository } = setup({ obligation: buildObligation({ status: 'paid' }), asaasPayment: { status: 'RECEIVED' } });

      await routes[H].at(-1)!(buildReq('webhook-token-1', { event: 'PAYMENT_REFUNDED', payment: { id: 'pay_1', externalReference: 'ob-1' } }), { json: jest.fn(), send: jest.fn() });

      expect(obligationRepository.markRefunded).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('Asaas confirma (status, valor com multa e referência) → marca como paga', async () => {
      const { routes, obligationRepository } = setup({ asaasPayment: { status: 'RECEIVED', value: 85 } });

      await routes[H].at(-1)!(buildReq('webhook-token-1', confirmed), { json: jest.fn(), send: jest.fn() });

      expect(obligationRepository.markPaid).toHaveBeenCalledWith('ob-1', expect.any(Date));
    });
  });
});
