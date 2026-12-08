import type { Request } from 'restify';

import { IRestaurantOperatorRepository } from '../../modules/restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { buildRestaurantOperatorMiddleware } from './restaurant-operator.middleware';
import { OperatorRemovedError } from './operator-removed.error';
import { handleError } from './error.handler';

function buildRequest(email?: string): Request {
  return { user: email ? { uid: 'uid-1', email } : undefined } as unknown as Request;
}

describe('restaurantOperatorMiddleware', () => {
  it('AC-9 (specs/0002-autenticacao): rejeita com 403 quando o e-mail não é operador de nenhum restaurante', async () => {
    const repository: Partial<IRestaurantOperatorRepository> = {
      findActiveOperatorByEmail: jest.fn().mockResolvedValue(null),
      findByEmail: jest.fn().mockResolvedValue(null),
    };
    const middleware = buildRestaurantOperatorMiddleware(repository as IRestaurantOperatorRepository);
    const req = buildRequest('fora-da-lista@example.com');

    const error = await middleware(req).catch((e: unknown) => e);
    expect(error).toMatchObject({ statusCode: 403 });
    // specs/0249 S52 — nunca foi operador: 403 genérico, sem o código de "acesso removido".
    expect(error).not.toBeInstanceOf(OperatorRemovedError);
  });

  it('specs/0249 S52: operador removido/desativado recebe OperatorRemovedError (403 + code operator_removed)', async () => {
    const repository: Partial<IRestaurantOperatorRepository> = {
      findActiveOperatorByEmail: jest.fn().mockResolvedValue(null),
      findByEmail: jest.fn().mockResolvedValue({ id: 'op-1', restaurantId: 'r-1', email: 'ex@example.com', role: 'financeiro', isActive: false, createdAt: new Date() }),
    };
    const middleware = buildRestaurantOperatorMiddleware(repository as IRestaurantOperatorRepository);

    const error = await middleware(buildRequest('ex@example.com')).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OperatorRemovedError);
    expect(error).toMatchObject({ statusCode: 403 });
    // Mesmo corpo de antes (message), só com o `code` a mais — retrocompatível com comanda/KDS/extensão.
    const done = jest.fn();
    handleError({ method: 'GET', getPath: () => '/x' } as unknown as Request, {} as never, error as never, done);
    expect(JSON.parse(JSON.stringify(error))).toEqual({ message: 'Seu acesso a esta retaguarda foi removido', code: 'operator_removed' });
    expect(done).toHaveBeenCalled();
  });

  it('rejeita com 403 quando o token não tem e-mail associado', async () => {
    const repository: Partial<IRestaurantOperatorRepository> = {
      findActiveOperatorByEmail: jest.fn(),
    };
    const middleware = buildRestaurantOperatorMiddleware(repository as IRestaurantOperatorRepository);
    const req = buildRequest(undefined);

    await expect(middleware(req)).rejects.toMatchObject({ statusCode: 403 });
    expect(repository.findActiveOperatorByEmail).not.toHaveBeenCalled();
  });

  it('AC-7 (specs/0019-checkout-visitante): rejeita com 403 uma sessão de visitante (Firebase Anonymous Auth, sem e-mail)', async () => {
    // REQ-7: o Firebase Admin SDK não distingue token anônimo de token Google por padrão — mas
    // `firebaseAuthMiddleware` só copia `email` pra `req.user` quando o token decodificado tem
    // um (uma conta anônima nunca tem). Não é código novo: já existe hoje (spec 0002), só
    // documenta/trava explicitamente que sessões de visitante (specs/0019) nunca passam por aqui
    // — `req.user` de uma sessão anônima real tem `uid`, mas nunca `email`, exatamente como o
    // teste acima ("token não tem e-mail associado"), sem tratamento especial nenhum pra
    // "conta anônima" — a rejeição é estrutural, pela ausência do campo.
    const repository: Partial<IRestaurantOperatorRepository> = {
      findActiveOperatorByEmail: jest.fn(),
    };
    const middleware = buildRestaurantOperatorMiddleware(repository as IRestaurantOperatorRepository);
    const anonymousSessionRequest = { user: { uid: 'anon-uid-1' } } as unknown as Request;

    await expect(middleware(anonymousSessionRequest)).rejects.toMatchObject({ statusCode: 403 });
    expect(repository.findActiveOperatorByEmail).not.toHaveBeenCalled();
  });

  it('AC-8 (specs/0002-autenticacao): disponibiliza req.restaurantId quando o e-mail é operador ativo', async () => {
    const repository: Partial<IRestaurantOperatorRepository> = {
      findActiveOperatorByEmail: jest
        .fn()
        .mockResolvedValue({ id: 'op-1', restaurantId: 'r-1', email: 'ana@example.com', isActive: true, createdAt: new Date() }),
    };
    const middleware = buildRestaurantOperatorMiddleware(repository as IRestaurantOperatorRepository);
    const req = buildRequest('ana@example.com');

    await middleware(req);

    expect(req.restaurantId).toBe('r-1');
  });

  it('disponibiliza acesso total apenas quando o operador é gerente autorizado', async () => {
    const repository: Partial<IRestaurantOperatorRepository> = {
      findActiveOperatorByEmail: jest.fn().mockResolvedValue({
        id: 'op-1',
        restaurantId: 'r-1',
        email: 'ana@example.com',
        role: 'gerente',
        hasFullAccess: true,
        isActive: true,
        createdAt: new Date(),
      }),
    };
    const middleware = buildRestaurantOperatorMiddleware(repository as IRestaurantOperatorRepository);
    const req = buildRequest('ana@example.com');

    await middleware(req);

    expect(req.hasFullAccess).toBe(true);
  });
});
