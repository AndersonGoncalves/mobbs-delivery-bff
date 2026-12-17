import type { Request, Response, Server } from 'restify';

import { SupportController } from '../../../support/presentation/support.controller';
import { DEFAULT_SUPPORT_SETTINGS } from '../../../support/domain/support-settings';
import type { IReseller } from '../../domain/entities/reseller.entity';
import type { IResellerSupportAgreement } from '../../domain/entities/reseller-support-agreement.entity';
import type { IResellerRepository } from '../../domain/repositories/reseller.repository.interface';
import type { IResellerSupportAgreementRepository } from '../../domain/repositories/reseller-support-agreement.repository.interface';
import { ResellerSupportProviderResolver } from './reseller-support-provider-resolver';

type Handler = (req: Request, res: Response) => Promise<void>;

const reseller: IReseller = {
  id: 'reseller-1', name: 'Ana Revendedora', email: 'ana@revenda.com', phone: '1', code: 'ABC123', isActive: true, createdAt: new Date(),
  supportContact: { whatsapp: '11988887777', email: 'suporte@ana.com', businessHours: 'Seg a sex, 9h às 18h' },
};
const agreement: IResellerSupportAgreement = {
  id: 'ag-1', resellerId: 'reseller-1', restaurantId: 'r-1', resellerClientId: 'client-1', rateBps: 4000,
  startedAt: new Date('2026-12-01T12:00:00Z'), startedBy: 'admin@x.com',
};

/** specs/0309 AC-12 (lado servidor) — `GET /support/mine` pelo controller real, com o resolver de `resellers`. */
function setup(options: { agreement?: IResellerSupportAgreement | null; reseller?: IReseller | null }) {
  const resolver = new ResellerSupportProviderResolver(
    { findActiveByRestaurant: jest.fn().mockResolvedValue(options.agreement ?? null) } as unknown as IResellerSupportAgreementRepository,
    { findById: jest.fn().mockResolvedValue(options.reseller ?? null) } as unknown as IResellerRepository,
  );
  const routes: Record<string, Handler[]> = {};
  const register = (method: string) => (path: string, ...handlers: Handler[]) => { routes[`${method} ${path}`] = handlers; };
  const operatorMiddleware = jest.fn(async (req: Request) => { req.restaurantId = 'r-1'; });
  new SupportController({ get: async () => DEFAULT_SUPPORT_SETTINGS, update: jest.fn() }, jest.fn(), resolver, operatorMiddleware)
    .initializeRoutes({ get: register('GET'), put: register('PUT') } as unknown as Server);
  return async () => {
    const json = jest.fn();
    const req = {} as Request;
    for (const handler of routes['GET /support/mine'].slice(1)) await handler(req, { json } as unknown as Response);
    return json.mock.calls[0];
  };
}

describe('GET /support/mine (specs/0309 REQ-18/REQ-20)', () => {
  it('AC-12: vínculo ativo com revendedor ativo → contato do revendedor', async () => {
    const [status, body] = await setup({ agreement, reseller })();
    expect(status).toBe(200);
    expect(body).toEqual({
      provider: 'reseller', agreementId: 'ag-1', since: agreement.startedAt,
      reseller: { name: 'Ana Revendedora', whatsapp: '11988887777', email: 'suporte@ana.com', businessHours: 'Seg a sex, 9h às 18h' },
    });
  });

  it('AC-12: sem vínculo (ou vínculo encerrado) → plataforma', async () => {
    const [, body] = await setup({ agreement: null, reseller })();
    expect(body).toEqual({ provider: 'platform' });
  });

  it('REQ-20: revendedor inativo ou sem contato → plataforma, mesmo com vínculo ainda ativo', async () => {
    expect((await setup({ agreement, reseller: { ...reseller, isActive: false } })())[1]).toEqual({ provider: 'platform' });
    expect((await setup({ agreement, reseller: { ...reseller, supportContact: undefined } })())[1]).toEqual({ provider: 'platform' });
  });
});
