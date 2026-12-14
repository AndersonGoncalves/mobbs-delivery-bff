import type { Request, Response, Server } from 'restify';

import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { ILalamoveConfig } from '../domain/entities/lalamove-config.entity';
import type { ILalamoveConfigRepository } from '../domain/repositories/lalamove-config.repository.interface';
import { LalamoveAddressNotFoundError, LalamoveDispatchService, LalamoveQuotationExpiredError } from '../domain/services/lalamove-dispatch.service';
import { LalamoveApiError } from '../infra/lalamove-client';
import { LalamoveOrderActionsController } from './lalamove-order-actions.controller';

type FakeRequest = Partial<Pick<Request, 'params' | 'body'>> & { restaurantId?: string };
type RouteHandler = (req: FakeRequest, res: Response) => Promise<void>;

function buildOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o-1', orderNumber: 1, customerId: 'c-1', restaurantId: 'r-1', items: [], orderType: 'delivery',
    status: 'emPreparo', statusHistory: [], subtotal: 30, deliveryFee: 5, discount: 0, total: 35,
    paymentMethod: 'pix', createdAt: new Date().toISOString(), ...overrides,
  };
}

const config = { restaurantId: 'r-1', apiKey: 'pk_test_1', apiSecret: 's' } as ILalamoveConfig;
const quote = { quotationId: 'q-1', expiresAt: '', total: '18.50', currency: 'BRL', serviceType: 'LALAGO' };

function setup(options: { enabled?: boolean; order?: Record<string, unknown>; service?: Partial<Record<'quote' | 'dispatch' | 'cancel', jest.Mock>> } = {}) {
  const routes: Record<string, RouteHandler[]> = {};
  const application = { post: (path: string, ...handlers: RouteHandler[]) => { routes[path] = handlers; } } as unknown as Server;
  const service = {
    quote: jest.fn().mockResolvedValue(quote),
    dispatch: jest.fn().mockResolvedValue(buildOrder({ lalamoveDelivery: { status: 'solicitado', orderId: 'lala-1' } })),
    cancel: jest.fn().mockResolvedValue(buildOrder({ lalamoveDelivery: { status: 'cancelado', orderId: 'lala-1' } })),
    ...options.service,
  };
  new LalamoveOrderActionsController(
    { findById: jest.fn().mockResolvedValue(buildOrder(options.order)) } as unknown as IOrderRepository,
    { findByRestaurantId: jest.fn().mockResolvedValue(config) } as unknown as ILalamoveConfigRepository,
    { isLalamoveIntegrationEnabled: jest.fn().mockResolvedValue(options.enabled ?? true) } as unknown as IPlatformConfigRepository,
    service as unknown as LalamoveDispatchService,
    jest.fn(),
  ).initializeRoutes(application);

  async function call(action: 'quote' | 'dispatch' | 'cancel', body: unknown = {}) {
    const json = jest.fn();
    const req: FakeRequest = { params: { id: 'o-1' }, body, restaurantId: 'r-1' };
    for (const handler of routes[`/restaurants/me/orders/:id/lalamove/${action}`].slice(3)) await handler(req, { json } as unknown as Response);
    return json;
  }
  return { call, service };
}

describe('LalamoveOrderActionsController (specs/0307-integracao-lalamove)', () => {
  it('AC-3: cotação devolve preço/distância/veículo sem gravar nada', async () => {
    const { call, service } = setup();
    const json = await call('quote');
    expect(json).toHaveBeenCalledWith(200, quote);
    expect(service.dispatch).not.toHaveBeenCalled();
  });

  it('AC-4: cotação vencida responde 409 QUOTATION_EXPIRED com a cotação nova', async () => {
    const { call } = setup({ service: { dispatch: jest.fn().mockRejectedValue(new LalamoveQuotationExpiredError({ ...quote, quotationId: 'q-2' })) } });
    const json = await call('dispatch', { quotationId: 'q-1' });
    expect(json).toHaveBeenCalledWith(409, expect.objectContaining({ code: 'QUOTATION_EXPIRED', quote: expect.objectContaining({ quotationId: 'q-2' }) }));
  });

  it.each([
    ['motoboy próprio', { deliveryMotoboy: { id: 'm', name: 'Zé' } }],
    ['Uber ativa', { uberDelivery: { status: 'aceito' } }],
    ['99 Entrega ativa', { entregaDelivery: { status: 'aceito' } }],
    ['Lalamove ativa', { lalamoveDelivery: { status: 'solicitado', orderId: 'x' } }],
  ])('AC-5: pedido com %s recusa cotação e despacho (409)', async (_label, order) => {
    const { call, service } = setup({ order });
    await expect(call('quote')).rejects.toMatchObject({ statusCode: 409 });
    await expect(call('dispatch', { quotationId: 'q-1' })).rejects.toMatchObject({ statusCode: 409 });
    expect(service.dispatch).not.toHaveBeenCalled();
  });

  it('REQ-4: entrega Lalamove cancelada ou sem motorista libera o pedido', async () => {
    const { call } = setup({ order: { lalamoveDelivery: { status: 'sem_motorista', orderId: 'x' } } });
    await expect(call('quote')).resolves.toBeDefined();
  });

  it.each([
    ['fora da área', new LalamoveApiError('x', 422, 'ERR_OUT_OF_SERVICE_AREA'), 'Endereço fora da área atendida pela Lalamove.'],
    ['saldo insuficiente', new LalamoveApiError('x', 402, 'ERR_INSUFFICIENT_CREDIT'), 'Saldo insuficiente na carteira Lalamove. Recarregue no app ou no portal da Lalamove.'],
    ['credencial recusada', new LalamoveApiError('x', 401), 'Credenciais da Lalamove recusadas. Confira a API key e o secret em Integrações > Lalamove.'],
    ['limite de chamadas', new LalamoveApiError('x', 429, 'ERR_RATE_LIMIT_EXCEEDED'), 'Muitas chamadas à Lalamove. Tente de novo em instantes.'],
    ['telefone inválido', new LalamoveApiError('x', 422, 'ERR_INVALID_PHONE_NUMBER'), 'Telefone do cliente ou do restaurante inválido para a Lalamove.'],
  ])('AC-10: %s responde 422 com mensagem em português', async (_label, error, message) => {
    const { call } = setup({ service: { quote: jest.fn().mockRejectedValue(error) } });
    await expect(call('quote')).rejects.toMatchObject({ statusCode: 422, message });
  });

  it('AC-10: endereço não localizado responde 422', async () => {
    const { call } = setup({ service: { quote: jest.fn().mockRejectedValue(new LalamoveAddressNotFoundError('entrega')) } });
    await expect(call('quote')).rejects.toMatchObject({ statusCode: 422 });
  });

  it('AC-9: cancela entrega procurando motorista; recusa da Lalamove (motorista há mais de 5 min) vira 422', async () => {
    const ok = setup({ order: { lalamoveDelivery: { status: 'solicitado', orderId: 'lala-1' } } });
    await ok.call('cancel');
    expect(ok.service.cancel).toHaveBeenCalled();

    const refused = setup({
      order: { lalamoveDelivery: { status: 'aceito', orderId: 'lala-1' } },
      service: { cancel: jest.fn().mockRejectedValue(new LalamoveApiError('x', 409, 'ERR_CANCELLATION_FORBIDDEN')) },
    });
    await expect(refused.call('cancel')).rejects.toMatchObject({ statusCode: 422, message: 'A Lalamove não permite cancelar: o motorista aceitou há mais de 5 minutos.' });
  });

  it('AC-11: switch global desligado recusa cotação, despacho e cancelamento (403)', async () => {
    const { call, service } = setup({ enabled: false });
    await expect(call('quote')).rejects.toMatchObject({ statusCode: 403 });
    await expect(call('dispatch', { quotationId: 'q-1' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(call('cancel')).rejects.toMatchObject({ statusCode: 403 });
    expect(service.quote).not.toHaveBeenCalled();
  });

  it('pedido de retirada não pode ir pela Lalamove', async () => {
    const { call } = setup({ order: { orderType: 'pickup' } });
    await expect(call('quote')).rejects.toMatchObject({ statusCode: 400 });
  });
});
