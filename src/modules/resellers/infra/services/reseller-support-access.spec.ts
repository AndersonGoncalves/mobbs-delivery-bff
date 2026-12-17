import type { Request, Response, Server } from 'restify';

import { buildRestaurantOperatorMiddleware } from '../../../../shared/http/restaurant-operator.middleware';
import { SupportRestaurantRequiredError } from '../../../../shared/http/support-access';
import { BillingBlockedError } from '../../../../shared/http/billing-blocked.error';
import type { IRestaurantOperatorRepository } from '../../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { SupportAccessController } from '../../../support-access/presentation/support-access.controller';
import type { IReseller } from '../../domain/entities/reseller.entity';
import type { IResellerSupportAgreement } from '../../domain/entities/reseller-support-agreement.entity';
import type { IResellerRepository } from '../../domain/repositories/reseller.repository.interface';
import type { IResellerSupportAgreementRepository } from '../../domain/repositories/reseller-support-agreement.repository.interface';
import { ResellerSupportAccessResolver } from './reseller-support-access';

type Handler = (req: Request, res: Response) => Promise<void>;

const reseller: IReseller = { id: 'reseller-1', name: 'Ana', email: 'ana@revenda.com', phone: '1', code: 'ABC123', isActive: true, createdAt: new Date() };

/** specs/0309 AC-13 — revendedor com vínculo ativo em 2 restaurantes (r-1, r-2); r-3 é de outro. */
function setup(options: { resellerActive?: boolean; operator?: object | null; blocked?: boolean } = {}) {
  const agreements: IResellerSupportAgreement[] = ['r-1', 'r-2'].map((restaurantId, index) => ({
    id: `ag-${index}`, resellerId: 'reseller-1', restaurantId, resellerClientId: `c-${index}`, rateBps: 4000, startedAt: new Date('2026-12-01'), startedBy: 'admin',
  }));
  const supportAgreementRepository = {
    findActiveByRestaurant: async (restaurantId: string) => agreements.find((a) => a.restaurantId === restaurantId && !a.endedAt) ?? null,
    listActiveByReseller: async (resellerId: string) => agreements.filter((a) => a.resellerId === resellerId && !a.endedAt),
  } as unknown as IResellerSupportAgreementRepository;
  const resellerRepository = {
    findByEmail: async (email: string) => (email === 'ana@revenda.com' ? { ...reseller, isActive: options.resellerActive ?? true } : null),
  } as unknown as IResellerRepository;
  const access = new ResellerSupportAccessResolver(resellerRepository, supportAgreementRepository);
  const operatorRepository = {
    findActiveOperatorByEmail: jest.fn().mockResolvedValue(options.operator ?? null),
    findByEmail: jest.fn().mockResolvedValue(null),
  } as unknown as IRestaurantOperatorRepository;
  const restaurantRepository = {
    findById: async (id: string) => ({ id, name: `Loja ${id}`, billing: options.blocked ? { status: 'blocked' } : undefined }),
  };
  const middleware = buildRestaurantOperatorMiddleware(operatorRepository, restaurantRepository as never, { emails: ['suporte@bsdelivery.com.br'], restaurantRepository: restaurantRepository as never }, access);
  const request = (restaurantId?: string, email = 'ana@revenda.com') =>
    ({ user: { uid: 'u', email }, headers: restaurantId ? { 'x-restaurant-id': restaurantId } : {} }) as unknown as Request;
  return { middleware, request, agreements };
}

describe('Revendedor na retaguarda do cliente (specs/0309 REQ-21)', () => {
  it('AC-13: com vínculo ativo entra como "Revendedor <nome>", papel Gerente, sem acesso total', async () => {
    const { middleware, request } = setup();
    const req = request('r-1');
    await middleware(req);
    expect(req).toMatchObject({ restaurantId: 'r-1', operatorRole: 'gerente', hasFullAccess: false, operatorId: 'revendedor-reseller-1', operatorName: 'Revendedor Ana' });
  });

  it('AC-13: restaurante sem vínculo com ele, ou sem restaurante escolhido → volta para a escolha', async () => {
    const { middleware, request } = setup();
    await expect(middleware(request('r-3'))).rejects.toBeInstanceOf(SupportRestaurantRequiredError);
    await expect(middleware(request())).rejects.toBeInstanceOf(SupportRestaurantRequiredError);
  });

  it('AC-13: encerrar o vínculo corta o acesso na próxima requisição', async () => {
    const { middleware, request, agreements } = setup();
    await middleware(request('r-1'));
    agreements[0].endedAt = new Date();
    await expect(middleware(request('r-1'))).rejects.toBeInstanceOf(SupportRestaurantRequiredError);
  });

  it('revendedor inativo não entra; restaurante bloqueado por cobrança bloqueia o revendedor também', async () => {
    await expect(setup({ resellerActive: false }).middleware(setup().request('r-1'))).rejects.toMatchObject({ statusCode: 403 });
    await expect(setup({ blocked: true }).middleware(setup().request('r-1'))).rejects.toBeInstanceOf(BillingBlockedError);
  });

  it('revendedor que também é operador da própria loja: sem cabeçalho entra na loja dele; com cabeçalho, no cliente', async () => {
    const own = { id: 'op-1', restaurantId: 'r-own', email: 'ana@revenda.com', name: 'Ana', role: 'dono', isActive: true, createdAt: new Date() };
    const { middleware, request } = setup({ operator: own });
    const ownReq = request();
    await middleware(ownReq);
    expect(ownReq).toMatchObject({ restaurantId: 'r-own', operatorRole: 'dono' });
    const clientReq = request('r-2');
    await middleware(clientReq);
    expect(clientReq).toMatchObject({ restaurantId: 'r-2', operatorRole: 'gerente' });
  });

  it('AC-13: a escolha de restaurantes do revendedor mostra só os 2 clientes com vínculo ativo', async () => {
    const { agreements } = setup();
    const access = new ResellerSupportAccessResolver(
      { findByEmail: async () => reseller } as unknown as IResellerRepository,
      { listActiveByReseller: async () => agreements.filter((a) => !a.endedAt) } as unknown as IResellerSupportAgreementRepository,
    );
    const restaurants = ['r-1', 'r-2', 'r-3'].map((id) => ({ id, name: `Loja ${id}`, slug: id, isActive: true }));
    const routes: Record<string, Handler[]> = {};
    const register = (path: string, ...handlers: Handler[]) => { routes[path] = handlers; };
    new SupportAccessController({ listAll: async () => restaurants as never }, ['suporte@bsdelivery.com.br'], access)
      .initializeRoutes({ get: register } as unknown as Server);
    const call = async (path: string) => {
      const json = jest.fn();
      const req = { user: { email: 'ana@revenda.com' }, query: {} } as unknown as Request;
      for (const handler of routes[path].slice(1)) await handler(req, { json, header: jest.fn() } as unknown as Response);
      return json.mock.calls[0][1];
    };

    expect(await call('/support-access/me')).toEqual({ isSupport: true, kind: 'reseller' });
    expect((await call('/support-access/restaurants')).map((r: { id: string }) => r.id)).toEqual(['r-1', 'r-2']);
  });
});
