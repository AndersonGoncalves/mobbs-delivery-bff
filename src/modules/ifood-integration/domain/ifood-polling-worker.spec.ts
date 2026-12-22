import { IFoodPollingWorker, parseIFoodDispute } from './ifood-polling-worker';
import { IFoodAuthService } from '../infra/ifood-auth.service';
import { IFoodClient, IFoodOrderDetails } from '../infra/ifood-client';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { environment } from '../../../shared/config/environment';
import { IFoodHttpError } from '../infra/ifood-http-error';

function buildRestaurant(overrides: Partial<IRestaurant> = {}): IRestaurant {
  return { id: 'r-1', name: 'Prime Pizza', slug: 'prime-pizza', isActive: true, businessHours: [], minimumOrderValue: 0, ...overrides } as IRestaurant;
}

function buildIFoodOrder(overrides: Partial<IFoodOrderDetails> = {}): IFoodOrderDetails {
  return {
    id: 'ifood-o-1',
    displayId: '123',
    orderType: 'DELIVERY',
    customer: { name: 'Ana', phone: '11999999999' },
    items: [{ id: 'i-1', name: 'Pizza', quantity: 1, unitPrice: 40, totalPrice: 40 }],
    total: { orderAmount: 40 },
    ...overrides,
  };
}

describe('IFoodPollingWorker (specs/0090-integracao-ifood REQ-2/REQ-3/REQ-4)', () => {
  function build(restaurants: IRestaurant[]) {
    const restaurantRepository = { listAll: jest.fn().mockResolvedValue(restaurants), updateIFoodSyncStatus: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<IRestaurantRepository>;
    const customerRepository = { createStandalone: jest.fn().mockResolvedValue({ id: 'cust-1' }) } as unknown as ICustomerRepository;
    const orderRepository = { create: jest.fn().mockResolvedValue({ id: 'o-1' }), findById: jest.fn().mockResolvedValue(null), updateIFoodDispute: jest.fn().mockResolvedValue({ id: 'ifood-o-1' }) } as unknown as IOrderRepository;
    const statusSync = { applyMarketplaceStatus: jest.fn().mockResolvedValue(undefined) };
    const authService = { getAccessToken: jest.fn().mockResolvedValue('token-1') } as unknown as IFoodAuthService;
    const ifoodClient = {
      getEvents: jest.fn().mockResolvedValue([]),
      acknowledgeEvents: jest.fn().mockResolvedValue(undefined),
      getOrderDetails: jest.fn().mockResolvedValue(buildIFoodOrder()),
      confirmOrder: jest.fn(),
      requestCancellation: jest.fn(),
    } as unknown as jest.Mocked<IFoodClient>;

    const worker = new IFoodPollingWorker(restaurantRepository, customerRepository, orderRepository, authService, ifoodClient, statusSync);
    return { worker, restaurantRepository, customerRepository, orderRepository, authService, ifoodClient, statusSync };
  }

  it('ignora restaurantes sem credencial do iFood configurada', async () => {
    const { worker, ifoodClient } = build([buildRestaurant({ ifoodMerchantId: undefined })]);

    await worker.run();

    expect(ifoodClient.getEvents).not.toHaveBeenCalled();
  });

  describe('specs/0236 — app da plataforma', () => {
    const original = { ...environment.ifood };
    afterEach(() => Object.assign(environment.ifood, original));

    it('AC-1: restaurante só com Merchant ID faz polling com as credenciais da plataforma', async () => {
      Object.assign(environment.ifood, { clientId: 'platform-id', clientSecret: 'platform-secret' });
      const { worker, authService, ifoodClient } = build([buildRestaurant({ ifoodMerchantId: 'merchant-1' })]);

      await worker.run();

      expect(authService.getAccessToken).toHaveBeenCalledWith('platform-id', 'platform-secret');
      expect(ifoodClient.getEvents).toHaveBeenCalledWith('token-1', 'merchant-1');
    });

    it('AC-2: credenciais próprias do restaurante têm precedência sobre as da plataforma', async () => {
      Object.assign(environment.ifood, { clientId: 'platform-id', clientSecret: 'platform-secret' });
      const { worker, authService } = build([buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' })]);

      await worker.run();

      expect(authService.getAccessToken).toHaveBeenCalledWith('client-1', 'secret-1');
    });

    it('sem app da plataforma, restaurante só com Merchant ID é ignorado', async () => {
      Object.assign(environment.ifood, { clientId: undefined, clientSecret: undefined });
      const { worker, ifoodClient } = build([buildRestaurant({ ifoodMerchantId: 'merchant-1' })]);

      await worker.run();

      expect(ifoodClient.getEvents).not.toHaveBeenCalled();
    });
  });

  it('AC-2: evento "pedido colocado" (PLC) cria um Order interno com source "ifood" e reconhece o evento', async () => {
    const { worker, customerRepository, orderRepository, ifoodClient } = build([
      buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' }),
    ]);
    (ifoodClient.getEvents as jest.Mock).mockResolvedValue([{ id: 'e-1', code: 'PLC', orderId: 'ifood-o-1', createdAt: '2026-10-28T00:00:00Z' }]);

    await worker.run();

    expect(ifoodClient.getEvents).toHaveBeenCalledWith('token-1', 'merchant-1');
    expect(customerRepository.createStandalone).toHaveBeenCalledWith('Ana', '11999999999', 'r-1');
    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ id: 'ifood-o-1', restaurantId: 'r-1', customerId: 'cust-1', source: 'ifood' }));
    expect(ifoodClient.acknowledgeEvents).toHaveBeenCalledWith('token-1', ['e-1']);
  });

  it('eventos que não são "pedido colocado" só são reconhecidos, sem criar Order', async () => {
    const { worker, orderRepository, ifoodClient } = build([
      buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' }),
    ]);
    (ifoodClient.getEvents as jest.Mock).mockResolvedValue([{ id: 'e-2', code: 'CFM', orderId: 'ifood-o-1', createdAt: '2026-10-28T00:00:00Z' }]);

    await worker.run();

    expect(orderRepository.create).not.toHaveBeenCalled();
    expect(ifoodClient.acknowledgeEvents).toHaveBeenCalledWith('token-1', ['e-2']);
  });

  it('AC-2: não duplica — um restaurante com erro no polling não impede os demais', async () => {
    const { worker, ifoodClient, authService } = build([
      buildRestaurant({ id: 'r-1', ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' }),
      buildRestaurant({ id: 'r-2', ifoodMerchantId: 'merchant-2', ifoodClientId: 'client-2', ifoodClientSecret: 'secret-2' }),
    ]);
    (authService.getAccessToken as jest.Mock).mockRejectedValueOnce(new Error('credencial inválida')).mockResolvedValueOnce('token-2');

    await worker.run();

    expect(ifoodClient.getEvents).toHaveBeenCalledWith('token-2', 'merchant-2');
  });

  it('um evento que falha ao processar não é reconhecido, mas os demais continuam', async () => {
    const { worker, orderRepository, ifoodClient } = build([
      buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' }),
    ]);
    (ifoodClient.getEvents as jest.Mock).mockResolvedValue([
      { id: 'e-1', code: 'PLC', orderId: 'ifood-o-1', createdAt: '2026-10-28T00:00:00Z' },
      { id: 'e-2', code: 'PLC', orderId: 'ifood-o-2', createdAt: '2026-10-28T00:00:01Z' },
    ]);
    (orderRepository.create as jest.Mock).mockRejectedValueOnce(new Error('falha ao criar')).mockResolvedValueOnce({ id: 'o-2' });

    await worker.run();

    expect(ifoodClient.acknowledgeEvents).toHaveBeenCalledWith('token-1', ['e-2']);
  });

  // specs/0090 T015 (achado de homologação 30/11/2026) — evento "pedido colocado" reentregue (não
  // reconhecido no ciclo anterior) de um pedido que já existe: só reconhece, sem duplicar.
  it('PLC de um pedido que já existe (mesmo id do iFood) só é reconhecido, sem criar cliente nem pedido', async () => {
    const { worker, customerRepository, orderRepository, ifoodClient } = build([
      buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' }),
    ]);
    (ifoodClient.getEvents as jest.Mock).mockResolvedValue([{ id: 'e-1', code: 'PLC', orderId: 'ifood-o-1', createdAt: '2026-10-28T00:00:00Z' }]);
    (orderRepository.findById as jest.Mock).mockResolvedValue({ id: 'ifood-o-1' });

    await worker.run();

    expect(orderRepository.findById).toHaveBeenCalledWith('ifood-o-1');
    expect(ifoodClient.getOrderDetails).not.toHaveBeenCalled();
    expect(customerRepository.createStandalone).not.toHaveBeenCalled();
    expect(orderRepository.create).not.toHaveBeenCalled();
    expect(ifoodClient.acknowledgeEvents).toHaveBeenCalledWith('token-1', ['e-1']);
  });

  // specs/0235 — eventos depois do "pedido novo".
  describe('eventos de acompanhamento (specs/0235)', () => {
    const connected = () => buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' });

    it('AC-2: HANDSHAKE_DISPUTE grava a negociação pendente no pedido e reconhece o evento', async () => {
      const { worker, orderRepository, ifoodClient } = build([connected()]);
      (orderRepository.findById as jest.Mock).mockResolvedValue({ id: 'ifood-o-1' });
      (ifoodClient.getEvents as jest.Mock).mockResolvedValue([{
        id: 'e-9', code: 'HSD', fullCode: 'HANDSHAKE_DISPUTE', orderId: 'ifood-o-1', createdAt: '2026-11-30T00:00:00Z',
        metadata: { disputeId: 'd-1', action: 'CANCELLATION', message: 'Cliente desistiu', expiresAt: '2026-11-30T00:05:00Z', timeoutAction: 'ACCEPT_CANCELLATION', acceptCancellationReasons: ['R1', 'R2'] },
      }]);

      await worker.run();

      expect(orderRepository.updateIFoodDispute).toHaveBeenCalledWith('ifood-o-1', {
        disputeId: 'd-1', action: 'CANCELLATION', message: 'Cliente desistiu', expiresAt: '2026-11-30T00:05:00Z',
        timeoutAction: 'ACCEPT_CANCELLATION', acceptReasons: ['R1', 'R2'], status: 'pending',
      });
      expect(ifoodClient.acknowledgeEvents).toHaveBeenCalledWith('token-1', ['e-9']);
    });

    it('AC-3: HANDSHAKE_SETTLEMENT encerra a negociação pendente', async () => {
      const { worker, orderRepository, ifoodClient } = build([connected()]);
      (orderRepository.findById as jest.Mock).mockResolvedValue({ id: 'ifood-o-1', ifoodDispute: { disputeId: 'd-1', status: 'pending' } });
      (ifoodClient.getEvents as jest.Mock).mockResolvedValue([{ id: 'e-10', code: 'HSS', fullCode: 'HANDSHAKE_SETTLEMENT', orderId: 'ifood-o-1', createdAt: '2026-11-30T00:00:00Z' }]);

      await worker.run();

      expect(orderRepository.updateIFoodDispute).toHaveBeenCalledWith('ifood-o-1', { disputeId: 'd-1', status: 'settled' });
    });

    it.each([
      ['CAN', 'cancelado', 'Cancelado no iFood'],
      ['CFM', 'confirmado', undefined],
      ['DSP', 'saiuParaEntrega', undefined],
      ['CON', 'entregue', undefined],
    ])('AC-4: evento %s sincroniza o pedido local para "%s"', async (code, target, reason) => {
      const { worker, statusSync, ifoodClient } = build([connected()]);
      (ifoodClient.getEvents as jest.Mock).mockResolvedValue([{ id: 'e-11', code, orderId: 'ifood-o-1', createdAt: '2026-11-30T00:00:00Z' }]);

      await worker.run();

      expect(statusSync.applyMarketplaceStatus).toHaveBeenCalledWith('ifood-o-1', target, reason);
      expect(ifoodClient.acknowledgeEvents).toHaveBeenCalledWith('token-1', ['e-11']);
    });

    it('AC-5: negociação de pedido que não existe aqui é só reconhecida', async () => {
      const { worker, orderRepository, ifoodClient } = build([connected()]);
      (ifoodClient.getEvents as jest.Mock).mockResolvedValue([{ id: 'e-12', code: 'HSD', orderId: 'desconhecido', createdAt: '2026-11-30T00:00:00Z', metadata: { disputeId: 'd-2' } }]);

      await worker.run();

      expect(orderRepository.updateIFoodDispute).not.toHaveBeenCalled();
      expect(ifoodClient.acknowledgeEvents).toHaveBeenCalledWith('token-1', ['e-12']);
    });

    it('parseIFoodDispute aceita o id como "id" e motivos como objetos', () => {
      expect(parseIFoodDispute({ id: 'd-3', acceptCancellationReasons: [{ code: 'A' }, { reason: 'B' }] })).toMatchObject({ disputeId: 'd-3', acceptReasons: ['A', 'B'], status: 'pending' });
      expect(parseIFoodDispute({})).toBeNull();
    });
  });

  describe('specs/0349 — situação da conexão (AC-1)', () => {
    const original = { ...environment.ifood };
    beforeEach(() => Object.assign(environment.ifood, { clientId: 'platform-id', clientSecret: 'platform-secret' }));
    afterEach(() => Object.assign(environment.ifood, original));

    it('403 no token grava "sem-permissao", sem mensagem', async () => {
      const { worker, authService, restaurantRepository } = build([buildRestaurant({ ifoodMerchantId: 'merchant-1' })]);
      (authService.getAccessToken as jest.Mock).mockRejectedValue(new IFoodHttpError('iFood OAuth respondeu 403: {"message":"No permissions granted to client x"}', 403));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      await worker.run();

      expect(restaurantRepository.updateIFoodSyncStatus).toHaveBeenCalledWith('r-1', 'sem-permissao', undefined);
    });

    it('polling com sucesso grava "ok"', async () => {
      const { worker, restaurantRepository } = build([buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodSyncStatus: 'sem-permissao' })]);

      await worker.run();

      expect(restaurantRepository.updateIFoodSyncStatus).toHaveBeenCalledWith('r-1', 'ok', undefined);
    });

    it('500 na busca de eventos grava "erro" só com o status (sem o corpo da resposta)', async () => {
      const { worker, ifoodClient, restaurantRepository } = build([buildRestaurant({ ifoodMerchantId: 'merchant-1' })]);
      ifoodClient.getEvents.mockRejectedValue(new IFoodHttpError('iFood API respondeu 500: corpo com client id', 500));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      await worker.run();

      expect(restaurantRepository.updateIFoodSyncStatus).toHaveBeenCalledWith('r-1', 'erro', 'O iFood respondeu 500.');
    });

    it('situação igual à gravada não grava de novo', async () => {
      const { worker, restaurantRepository } = build([buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodSyncStatus: 'ok' })]);

      await worker.run();

      expect(restaurantRepository.updateIFoodSyncStatus).not.toHaveBeenCalled();
    });

    it('falha ao gravar a situação não impede o polling das outras lojas', async () => {
      const { worker, ifoodClient, restaurantRepository } = build([
        buildRestaurant({ id: 'r-1', ifoodMerchantId: 'merchant-1' }),
        buildRestaurant({ id: 'r-2', ifoodMerchantId: 'merchant-2' }),
      ]);
      restaurantRepository.updateIFoodSyncStatus.mockRejectedValueOnce(new Error('mongo fora'));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      await worker.run();

      expect(ifoodClient.getEvents).toHaveBeenCalledWith('token-1', 'merchant-2');
      expect(restaurantRepository.updateIFoodSyncStatus).toHaveBeenCalledWith('r-2', 'ok', undefined);
    });
  });
});
