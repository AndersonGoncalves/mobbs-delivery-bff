import type { Request } from 'restify';

import type { IRestaurantOperator } from '../../modules/restaurant-operators/domain/entities/restaurant-operator.entity';
import type { IRestaurantOperatorRepository } from '../../modules/restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import type { IRestaurant } from '../../modules/restaurants/domain/entities/restaurant.entity';
import type { IReseller } from '../../modules/resellers/domain/entities/reseller.entity';
import type { IResellerRepository } from '../../modules/resellers/domain/repositories/reseller.repository.interface';
import type { IResellerSupportAgreementRepository } from '../../modules/resellers/domain/repositories/reseller-support-agreement.repository.interface';
import { ResellerSupportAccessResolver } from '../../modules/resellers/infra/services/reseller-support-access';
import { EmailNotVerifiedError, GoogleLoginRequiredError, isEmailTrusted } from './email-verification';
import { handleError } from './error.handler';
import type { AuthenticatedUser } from './firebase-auth.middleware';
import { buildPlatformAdminMiddleware } from './platform-admin.middleware';
import { buildResellerMiddleware } from './reseller.middleware';
import { buildRestaurantOperatorMiddleware } from './restaurant-operator.middleware';
import { parseSupportEmails } from './support-access';

const UNVERIFIED_PASSWORD: Omit<AuthenticatedUser, 'uid' | 'email'> = { emailVerified: false, signInProvider: 'password' };
const VERIFIED_PASSWORD: Omit<AuthenticatedUser, 'uid' | 'email'> = { emailVerified: true, signInProvider: 'password' };
const GOOGLE: Omit<AuthenticatedUser, 'uid' | 'email'> = { emailVerified: true, signInProvider: 'google.com' };

function request(user: AuthenticatedUser, headers: Record<string, string> = {}): Request {
  return { user, headers } as unknown as Request;
}

function codeOf(error: unknown): unknown {
  handleError({ method: 'GET', getPath: () => '/x' } as unknown as Request, {} as never, error as never, jest.fn());
  return (JSON.parse(JSON.stringify(error)) as { code?: string }).code;
}

const restaurant = { id: 'r-1', name: 'Loja', slug: 'loja', isActive: true } as IRestaurant;

function operator(overrides: Partial<IRestaurantOperator> = {}): IRestaurantOperator {
  return { id: 'op-1', restaurantId: 'r-1', email: 'dono@loja.com', name: 'Dono', role: 'dono', isActive: true, createdAt: new Date(), ...overrides };
}

function operatorMiddleware(found: IRestaurantOperator | null) {
  const repository = {
    findActiveOperatorByEmail: jest.fn().mockResolvedValue(found),
    findByEmail: jest.fn().mockResolvedValue(found),
  } as unknown as IRestaurantOperatorRepository;
  const restaurants = { findById: jest.fn(async (id: string) => (id === restaurant.id ? restaurant : null)) };
  return buildRestaurantOperatorMiddleware(repository, restaurants, {
    emails: parseSupportEmails('suporte@bsdelivery.com.br'),
    restaurantRepository: restaurants,
  });
}

describe('specs/0361 A — login verificado', () => {
  describe('isEmailTrusted', () => {
    it('só senha com e-mail não confirmado deixa de ser confiável', () => {
      expect(isEmailTrusted({ ...UNVERIFIED_PASSWORD })).toBe(false);
      expect(isEmailTrusted({ ...VERIFIED_PASSWORD })).toBe(true);
      expect(isEmailTrusted({ ...GOOGLE })).toBe(true);
      expect(isEmailTrusted({ emailVerified: false, signInProvider: 'google.com' })).toBe(true);
      expect(isEmailTrusted(undefined)).toBe(false);
    });
  });

  describe('AC-1: operador da loja', () => {
    it('senha sem e-mail confirmado entra na loja que a própria conta criou (createdByUid)', async () => {
      const middleware = operatorMiddleware(operator({ createdByUid: 'uid-dono' }));
      const req = request({ uid: 'uid-dono', email: 'dono@loja.com', ...UNVERIFIED_PASSWORD });

      await expect(middleware(req)).resolves.toBeUndefined();
      expect(req.restaurantId).toBe('r-1');
    });

    it('operador convidado (sem createdByUid) com senha sem confirmar → 403 EMAIL_NOT_VERIFIED', async () => {
      const middleware = operatorMiddleware(operator({ email: 'convidado@x.com', role: 'gerente' }));
      const error = await middleware(request({ uid: 'uid-qualquer', email: 'convidado@x.com', ...UNVERIFIED_PASSWORD })).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(EmailNotVerifiedError);
      expect(error).toMatchObject({ statusCode: 403 });
      expect(codeOf(error)).toBe('EMAIL_NOT_VERIFIED');
    });

    it('outra conta com o e-mail do dono (uid diferente do createdByUid) e senha sem confirmar → 403', async () => {
      const middleware = operatorMiddleware(operator({ createdByUid: 'uid-dono' }));

      await expect(middleware(request({ uid: 'uid-invasor', email: 'dono@loja.com', ...UNVERIFIED_PASSWORD }))).rejects.toBeInstanceOf(EmailNotVerifiedError);
    });

    it('convidado com e-mail confirmado ou login Google entra normalmente', async () => {
      const middleware = operatorMiddleware(operator({ email: 'convidado@x.com', role: 'gerente' }));

      await expect(middleware(request({ uid: 'u', email: 'convidado@x.com', ...VERIFIED_PASSWORD }))).resolves.toBeUndefined();
      await expect(middleware(request({ uid: 'u', email: 'convidado@x.com', ...GOOGLE }))).resolves.toBeUndefined();
    });
  });

  describe('AC-1/AC-2: suporte', () => {
    it('suporte com senha (mesmo confirmada) → 403 GOOGLE_LOGIN_REQUIRED; com Google entra', async () => {
      const middleware = operatorMiddleware(null);
      for (const kind of [UNVERIFIED_PASSWORD, VERIFIED_PASSWORD]) {
        const error = await middleware(request({ uid: 'u', email: 'suporte@bsdelivery.com.br', ...kind }, { 'x-restaurant-id': 'r-1' })).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(GoogleLoginRequiredError);
        expect(error).toMatchObject({ statusCode: 403 });
        expect(codeOf(error)).toBe('GOOGLE_LOGIN_REQUIRED');
      }

      const req = request({ uid: 'u', email: 'suporte@bsdelivery.com.br', ...GOOGLE }, { 'x-restaurant-id': 'r-1' });
      await expect(middleware(req)).resolves.toBeUndefined();
      expect(req.restaurantId).toBe('r-1');
    });
  });

  describe('AC-1/AC-2: admin da plataforma', () => {
    const middleware = buildPlatformAdminMiddleware(['admin@bsdelivery.com.br']);

    it('e-mail da lista com senha (confirmada ou não) → 403; com Google → passa', async () => {
      await expect(middleware(request({ uid: 'u', email: 'admin@bsdelivery.com.br', ...UNVERIFIED_PASSWORD }))).rejects.toMatchObject({ statusCode: 403 });
      await expect(middleware(request({ uid: 'u', email: 'admin@bsdelivery.com.br', ...VERIFIED_PASSWORD }))).rejects.toBeInstanceOf(GoogleLoginRequiredError);
      await expect(middleware(request({ uid: 'u', email: 'admin@bsdelivery.com.br', ...GOOGLE }))).resolves.toBeUndefined();
    });

    it('e-mail fora da lista continua com o 403 genérico, mesmo com Google', async () => {
      const error = await middleware(request({ uid: 'u', email: 'outro@x.com', ...GOOGLE })).catch((e: unknown) => e);
      expect(error).toMatchObject({ statusCode: 403 });
      expect(error).not.toBeInstanceOf(GoogleLoginRequiredError);
    });
  });

  describe('AC-1: revenda', () => {
    const reseller = { id: 'rs-1', name: 'Revenda', email: 'rev@x.com', phone: '1', code: 'ABC123', isActive: true, createdAt: new Date(), signupUid: 'uid-rev' } as IReseller;
    const repository = { findByEmail: jest.fn(async () => reseller) } as unknown as IResellerRepository;
    const middleware = buildResellerMiddleware(repository);

    it('senha sem confirmar entra na própria revenda (signupUid) e não na de outra conta', async () => {
      const own = request({ uid: 'uid-rev', email: 'rev@x.com', ...UNVERIFIED_PASSWORD });
      await expect(middleware(own)).resolves.toBeUndefined();
      expect(own.resellerId).toBe('rs-1');

      await expect(middleware(request({ uid: 'uid-outro', email: 'rev@x.com', ...UNVERIFIED_PASSWORD }))).rejects.toBeInstanceOf(EmailNotVerifiedError);
      await expect(middleware(request({ uid: 'uid-outro', email: 'rev@x.com', ...VERIFIED_PASSWORD }))).resolves.toBeUndefined();
    });

    it('revendedor que faz o suporte de um cliente: senha sem confirmar só pela conta que cadastrou a revenda', async () => {
      const agreements = {
        findActiveByRestaurant: jest.fn().mockResolvedValue({ resellerId: 'rs-1', restaurantId: 'r-1' }),
        listActiveByReseller: jest.fn().mockResolvedValue([{ resellerId: 'rs-1', restaurantId: 'r-1' }]),
      } as unknown as IResellerSupportAgreementRepository;
      const resolver = new ResellerSupportAccessResolver(repository, agreements);
      const operatorRepository = {
        findActiveOperatorByEmail: jest.fn().mockResolvedValue(null),
        findByEmail: jest.fn().mockResolvedValue(null),
      } as unknown as IRestaurantOperatorRepository;
      const restaurants = { findById: jest.fn(async () => restaurant) };
      const opMiddleware = buildRestaurantOperatorMiddleware(operatorRepository, restaurants, undefined, resolver);

      await expect(opMiddleware(request({ uid: 'uid-rev', email: 'rev@x.com', ...UNVERIFIED_PASSWORD }, { 'x-restaurant-id': 'r-1' }))).resolves.toBeUndefined();
      await expect(opMiddleware(request({ uid: 'uid-outro', email: 'rev@x.com', ...UNVERIFIED_PASSWORD }, { 'x-restaurant-id': 'r-1' }))).rejects.toBeInstanceOf(EmailNotVerifiedError);
      // A lista de clientes para a escolha também não sai para outra conta com senha sem confirmar.
      await expect(resolver.listRestaurantIds('rev@x.com', 'uid-outro')).resolves.toEqual([]);
      await expect(resolver.listRestaurantIds('rev@x.com', 'uid-rev')).resolves.toEqual(['r-1']);
      await expect(resolver.listRestaurantIds('rev@x.com')).resolves.toEqual(['r-1']);
    });
  });
});
