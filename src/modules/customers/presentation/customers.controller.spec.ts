import type { Request, Response, Server } from 'restify';
import * as admin from 'firebase-admin';

import { IEmailService } from '../../../shared/email/i-email-service';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IAddressRepository } from '../domain/repositories/address.repository.interface';
import { ICustomerRepository } from '../domain/repositories/customer.repository.interface';
import { IFavoriteRepository } from '../domain/repositories/favorite.repository.interface';
import { environment } from '../../../shared/config/environment';
import { s3Client } from '../../../shared/storage/s3-client';
import { CustomersController } from './customers.controller';

jest.mock('../../../shared/storage/s3-client', () => ({ s3Client: { send: jest.fn() } }));

jest.mock('firebase-admin', () => ({
  apps: [],
  initializeApp: jest.fn(),
  auth: jest.fn(),
}));

type FakeRequest = Partial<Pick<Request, 'params' | 'body' | 'query'>> & {
  user?: { uid: string; email?: string; name?: string; picture?: string };
};
type FakeResponse = Partial<Pick<Response, 'json' | 'send'>>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  function register(method: string) {
    return (path: string, ...handlers: RouteHandler[]) => {
      routes[`${method} ${path}`] = handlers;
    };
  }
  const application = { get: register('GET'), post: register('POST'), put: register('PUT'), del: register('DEL'), patch: register('PATCH') };
  return { application: application as unknown as Server, routes };
}

// Pula `firebaseAuthMiddleware` (único da chain, tem spec própria) — injeta `req.user` manualmente.
async function runAuthenticatedChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(1)) {
    await handler(req, res);
  }
}

function buildCustomer(overrides: Record<string, unknown> = {}) {
  return { id: 'c-1', name: 'Ana', email: 'ana@example.com', ...overrides };
}

function buildFavorite(overrides: Record<string, unknown> = {}) {
  return {
    id: 'f-1',
    customerId: 'c-1',
    restaurantId: 'r-1',
    productId: 'p-1',
    createdAt: '2026-09-09T00:00:00.000Z',
    ...overrides,
  };
}

function buildOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o-1',
    orderNumber: 123,
    trackingToken: 'abc123',
    customerId: 'c-1',
    restaurantId: 'r-1',
    items: [],
    orderType: 'delivery',
    status: 'entregue',
    statusHistory: [],
    subtotal: 25,
    deliveryFee: 5,
    discount: 0,
    total: 30,
    paymentMethod: 'cash',
    createdAt: '2026-09-09T00:00:00.000Z',
    ...overrides,
  };
}

function buildAddress(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a-1',
    customerId: 'c-1',
    label: 'Casa',
    street: 'Rua A',
    number: '123',
    neighborhood: 'Centro',
    city: 'São Paulo',
    state: 'SP',
    zipCode: '01001000',
    isDefault: true,
    ...overrides,
  };
}

describe('CustomersController', () => {
  function setup(
    overrides: {
      customerRepository?: Partial<ICustomerRepository>;
      addressRepository?: Partial<IAddressRepository>;
      favoriteRepository?: Partial<IFavoriteRepository>;
      orderRepository?: Partial<IOrderRepository>;
      emailService?: Partial<IEmailService>;
    } = {},
  ) {
    const customerRepository: Partial<ICustomerRepository> = {
      findById: jest.fn().mockResolvedValue(buildCustomer()),
      upsertProfile: jest.fn().mockImplementation(async (id, patch) => ({ id, ...patch })),
      acceptTerms: jest.fn().mockImplementation(async (id, version) => ({
        ...buildCustomer(),
        termsAcceptedAt: '2026-09-09T00:00:00.000Z',
        termsVersionAccepted: version,
      })),
      anonymize: jest.fn().mockResolvedValue(undefined),
      ...overrides.customerRepository,
    };
    const addressRepository: Partial<IAddressRepository> = {
      listByCustomer: jest.fn().mockResolvedValue([buildAddress()]),
      findById: jest.fn().mockResolvedValue(buildAddress()),
      create: jest.fn().mockResolvedValue(buildAddress({ id: 'a-2' })),
      update: jest.fn().mockResolvedValue(buildAddress({ label: 'Trabalho' })),
      remove: jest.fn().mockResolvedValue([]),
      setDefault: jest.fn().mockResolvedValue([buildAddress()]),
      removeAllByCustomer: jest.fn().mockResolvedValue(undefined),
      ...overrides.addressRepository,
    };
    const favoriteRepository: Partial<IFavoriteRepository> = {
      listByRestaurant: jest.fn().mockResolvedValue([buildFavorite()]),
      listByCustomer: jest.fn().mockResolvedValue([buildFavorite()]),
      add: jest.fn().mockResolvedValue(buildFavorite()),
      remove: jest.fn().mockResolvedValue(undefined),
      ...overrides.favoriteRepository,
    };
    const orderRepository: Partial<IOrderRepository> = {
      findManyByCustomer: jest.fn().mockResolvedValue([buildOrder()]),
      ...overrides.orderRepository,
    };
    const emailService: Partial<IEmailService> = {
      send: jest.fn().mockResolvedValue(undefined),
      ...overrides.emailService,
    };
    const { application, routes } = buildFakeApplication();
    new CustomersController(
      customerRepository as ICustomerRepository,
      addressRepository as IAddressRepository,
      favoriteRepository as IFavoriteRepository,
      orderRepository as IOrderRepository,
      emailService as IEmailService,
    ).initializeRoutes(application);
    return { customerRepository, addressRepository, favoriteRepository, orderRepository, emailService, routes };
  }

  // Cadastro de visitante grava nome vazio; o nome do Google (token) completa quando ele entra.
  it('GET /customers/me completa nome vazio com o nome do token do Google', async () => {
    const { routes, customerRepository } = setup({
      customerRepository: { findById: jest.fn().mockResolvedValue(buildCustomer({ name: '', email: '' })) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /customers/me'], { user: { uid: 'c-1', name: 'Anderson Gonçalves', email: 'a@x.com' } }, { json });

    expect(customerRepository.findById).toHaveBeenCalledWith('c-1');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Anderson Gonçalves', email: 'a@x.com' }));
  });

  it('GET /customers/me sem foto gravada usa a foto do Google (token)', async () => {
    const { routes } = setup({
      customerRepository: { findById: jest.fn().mockResolvedValue(buildCustomer({ photoUrl: undefined })) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /customers/me'], { user: { uid: 'c-1', name: 'A', picture: 'https://lh3.google.com/foto.jpg' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ photoUrl: 'https://lh3.google.com/foto.jpg' }));
  });

  describe('DELETE /customers/me/avatar', () => {
    const ownPhotoUrl = `https://${environment.s3.bucket}.s3.${environment.s3.region}.amazonaws.com/customers/c-1/avatar-abc.jpg`;

    beforeEach(() => {
      jest.mocked(s3Client.send).mockClear();
    });

    it('apaga a foto enviada pelo cliente no bucket e tira a referência do cadastro', async () => {
      const removePhoto = jest.fn().mockResolvedValue(buildCustomer({ photoUrl: undefined }));
      const { routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(buildCustomer({ photoUrl: ownPhotoUrl })), removePhoto },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['DEL /customers/me/avatar'], { user: { uid: 'c-1', picture: 'https://lh3.google.com/foto.jpg' } }, { json });

      expect(removePhoto).toHaveBeenCalledWith('c-1');
      expect(s3Client.send).toHaveBeenCalledTimes(1);
      expect(jest.mocked(s3Client.send).mock.calls[0][0].input).toEqual({
        Bucket: environment.s3.bucket,
        Key: 'customers/c-1/avatar-abc.jpg',
      });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ photoUrl: 'https://lh3.google.com/foto.jpg' }));
    });

    it('não apaga arquivo de outro cliente nem foto que não é nossa (Google)', async () => {
      const otherClientUrl = `https://${environment.s3.bucket}.s3.${environment.s3.region}.amazonaws.com/customers/c-2/avatar-abc.jpg`;
      const { routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(buildCustomer({ photoUrl: otherClientUrl })), removePhoto: jest.fn().mockResolvedValue(buildCustomer()) },
      });

      await runAuthenticatedChain(routes['DEL /customers/me/avatar'], { user: { uid: 'c-1' } }, { json: jest.fn() });

      expect(s3Client.send).not.toHaveBeenCalled();
    });

    it('cliente que não existe recebe 404 e nada é apagado', async () => {
      const removePhoto = jest.fn();
      const { routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(null), removePhoto } });

      await expect(
        runAuthenticatedChain(routes['DEL /customers/me/avatar'], { user: { uid: 'c-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(removePhoto).not.toHaveBeenCalled();
      expect(s3Client.send).not.toHaveBeenCalled();
    });
  });

  it('AC-1: GET /customers/me devolve o Customer persistido quando já existe', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /customers/me'], { user: { uid: 'c-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ id: 'c-1', name: 'Ana' }));
  });

  it('GET /customers/me sintetiza o perfil a partir do token quando ainda não existe Customer persistido', async () => {
    const { routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(null) } });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['GET /customers/me'],
      { user: { uid: 'c-1', email: 'ana@example.com', name: 'Ana', picture: 'http://pic' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ id: 'c-1', name: 'Ana', email: 'ana@example.com', photoUrl: 'http://pic' }),
    );
  });

  it('AC-1: PUT /customers/me cria o Customer no primeiro acesso com name/email resolvidos do token', async () => {
    const { customerRepository, routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(null) } });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['PUT /customers/me'],
      { user: { uid: 'c-1', email: 'ana@example.com', name: 'Ana' }, body: { phone: '11999999999' } },
      { json },
    );

    expect(customerRepository.upsertProfile).toHaveBeenCalledWith('c-1', {
      name: 'Ana',
      email: 'ana@example.com',
      photoUrl: undefined,
      // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-3 — normalizado com "55" na
      // escrita (updateCustomerProfileSchema.phone), mesmo comportamento já aplicado em
      // restaurants.schemas.ts.
      phone: '5511999999999',
      document: undefined,
    });
  });

  // specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login REQ-6 — sessão anônima
  // (convidado) nunca tem e-mail no token Firebase; "Entrar com e-mail" manda o campo no corpo.
  it('REQ-6: PUT /customers/me grava o email do corpo quando o token não tem (sessão anônima)', async () => {
    const { customerRepository, routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(null) } });

    await runAuthenticatedChain(
      routes['PUT /customers/me'],
      { user: { uid: 'c-1' }, body: { name: 'Ana', email: 'ana@example.com' } },
      { json: jest.fn() },
    );

    expect(customerRepository.upsertProfile).toHaveBeenCalledWith('c-1', expect.objectContaining({ email: 'ana@example.com' }));
  });

  it('PUT /customers/me preserva campos existentes quando o corpo não os envia', async () => {
    const { customerRepository, routes } = setup({
      customerRepository: {
        findById: jest.fn().mockResolvedValue(buildCustomer({ phone: '11888888888', document: '52998224725' })),
      },
    });

    await runAuthenticatedChain(
      routes['PUT /customers/me'],
      { user: { uid: 'c-1' }, body: { name: 'Ana Nova' } },
      { json: jest.fn() },
    );

    expect(customerRepository.upsertProfile).toHaveBeenCalledWith(
      'c-1',
      expect.objectContaining({ name: 'Ana Nova', phone: '11888888888', document: '52998224725' }),
    );
  });

  // specs/0171-meios-pagamento-por-cliente REQ-4/AC-4 — o próprio cliente nunca consegue alterar
  // `allowedPaymentMethods` por `PUT /customers/me`: `updateCustomerProfileSchema` é uma allowlist
  // explícita (name/phone/document/email/photoUrl), então o campo simplesmente nunca chega no
  // patch montado pro repositório, mesmo se enviado no corpo da requisição.
  it('specs/0171: PUT /customers/me ignora allowedPaymentMethods enviado pelo próprio cliente', async () => {
    const { customerRepository, routes } = setup({
      customerRepository: {
        findById: jest.fn().mockResolvedValue(buildCustomer({ phone: '11888888888', document: '52998224725' })),
      },
    });

    await runAuthenticatedChain(
      routes['PUT /customers/me'],
      { user: { uid: 'c-1' }, body: { name: 'Ana Nova', allowedPaymentMethods: ['pix'] } },
      { json: jest.fn() },
    );

    const patch = (customerRepository.upsertProfile as jest.Mock).mock.calls[0][1];
    expect(patch).not.toHaveProperty('allowedPaymentMethods');
  });

  // specs/0077 — o "Salvar" do perfil (app antigo) mandava `document: ""` sem CPF e levava 400.
  it('specs/0077: PUT /customers/me com campos em branco (CPF/telefone vazios) NÃO falha e preserva os existentes', async () => {
    const { customerRepository, routes } = setup({
      customerRepository: {
        findById: jest.fn().mockResolvedValue(buildCustomer({ phone: '11888888888', document: '52998224725' })),
      },
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['PUT /customers/me'],
      { user: { uid: 'c-1' }, body: { name: 'Micheline', phone: '', document: '   ', email: '' } },
      { json },
    );

    expect(customerRepository.upsertProfile).toHaveBeenCalledWith(
      'c-1',
      expect.objectContaining({ name: 'Micheline', phone: '11888888888', document: '52998224725' }),
    );
    expect(json).toHaveBeenCalledWith(200, expect.anything());
  });

  it('specs/0077: PUT /customers/me com CPF em branco no primeiro acesso grava o cliente sem CPF', async () => {
    const { customerRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['PUT /customers/me'],
      { user: { uid: 'c-1', name: 'Ana', email: 'ana@example.com' }, body: { name: 'Micheline', document: '' } },
      { json: jest.fn() },
    );

    expect(customerRepository.upsertProfile).toHaveBeenCalledWith(
      'c-1',
      expect.objectContaining({ name: 'Micheline', document: undefined }),
    );
  });

  it('specs/0077: CPF preenchido e inválido continua sendo rejeitado (só o "em branco" foi relaxado)', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(routes['PUT /customers/me'], { user: { uid: 'c-1' }, body: { document: '123' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('AC-11: PUT /customers/me rejeita CPF com dígito verificador inválido', async () => {
    const { customerRepository, routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['PUT /customers/me'],
        { user: { uid: 'c-1' }, body: { document: '111.111.111-11' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(customerRepository.upsertProfile).not.toHaveBeenCalled();
  });

  it('0176: document null preserva CPF existente do próprio cliente', async () => {
    const { customerRepository, routes } = setup({
      customerRepository: { findById: jest.fn().mockResolvedValue(buildCustomer({ document: '529.982.247-25' })) },
    });
    await runAuthenticatedChain(
      routes['PUT /customers/me'],
      { user: { uid: 'c-1' }, body: { document: null } },
      { json: jest.fn() },
    );
    expect(customerRepository.upsertProfile).toHaveBeenCalledWith('c-1', expect.objectContaining({ document: '529.982.247-25' }));
  });

  it('AC-11: PUT /customers/me aceita CPF com dígito verificador válido', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['PUT /customers/me'],
        { user: { uid: 'c-1' }, body: { document: '529.982.247-25' } },
        { json: jest.fn() },
      ),
    ).resolves.toBeUndefined();
  });

  it('AC-2: GET /customers/me/addresses lista os endereços do próprio cliente (token, não da rota)', async () => {
    const { addressRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /customers/me/addresses'], { user: { uid: 'c-1' } }, { json });

    expect(addressRepository.listByCustomer).toHaveBeenCalledWith('c-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'a-1' })]);
  });

  it('AC-3: POST /customers/me/addresses cria o endereço pro cliente do token', async () => {
    const { addressRepository, routes } = setup();
    const json = jest.fn();
    const body = { label: 'Casa', street: 'Rua A', number: '123', neighborhood: 'Centro', city: 'São Paulo', state: 'SP', zipCode: '01001000' };

    await runAuthenticatedChain(routes['POST /customers/me/addresses'], { user: { uid: 'c-1' }, body }, { json });

    expect(addressRepository.create).toHaveBeenCalledWith('c-1', body);
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'a-2' }));
  });

  it('AC-4: PUT /customers/me/addresses/:id edita um endereço do próprio cliente', async () => {
    const { routes } = setup();
    const json = jest.fn();
    const body = { label: 'Trabalho', street: 'Rua A', number: '123', neighborhood: 'Centro', city: 'São Paulo', state: 'SP', zipCode: '01001000' };

    await runAuthenticatedChain(
      routes['PUT /customers/me/addresses/:id'],
      { user: { uid: 'c-1' }, params: { id: 'a-1' }, body },
      { json },
    );

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ label: 'Trabalho' }));
  });

  it('PUT /customers/me/addresses/:id lança 404 quando o endereço é de outro cliente', async () => {
    const { routes } = setup({ addressRepository: { findById: jest.fn().mockResolvedValue(buildAddress({ customerId: 'outro' })) } });
    const body = { label: 'x', street: 'Rua A', number: '123', neighborhood: 'Centro', city: 'São Paulo', state: 'SP', zipCode: '01001000' };

    await expect(
      runAuthenticatedChain(
        routes['PUT /customers/me/addresses/:id'],
        { user: { uid: 'c-1' }, params: { id: 'a-1' }, body },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-5/AC-7: DELETE /customers/me/addresses/:id remove e devolve a lista já reatribuída', async () => {
    const { addressRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['DEL /customers/me/addresses/:id'],
      { user: { uid: 'c-1' }, params: { id: 'a-1' } },
      { json },
    );

    expect(addressRepository.remove).toHaveBeenCalledWith('a-1');
    expect(json).toHaveBeenCalledWith(200, []);
  });

  it('DELETE /customers/me/addresses/:id lança 404 quando o endereço é de outro cliente', async () => {
    const { routes } = setup({ addressRepository: { findById: jest.fn().mockResolvedValue(buildAddress({ customerId: 'outro' })) } });

    await expect(
      runAuthenticatedChain(
        routes['DEL /customers/me/addresses/:id'],
        { user: { uid: 'c-1' }, params: { id: 'a-1' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-6: PATCH /customers/me/addresses/:id/default marca como padrão e devolve a lista atualizada', async () => {
    const { addressRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['PATCH /customers/me/addresses/:id/default'],
      { user: { uid: 'c-1' }, params: { id: 'a-1' } },
      { json },
    );

    expect(addressRepository.setDefault).toHaveBeenCalledWith('c-1', 'a-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'a-1' })]);
  });

  it('AC-2: PATCH /customers/me/terms-acceptance grava a versão aceita', async () => {
    const { customerRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['PATCH /customers/me/terms-acceptance'],
      { user: { uid: 'c-1' }, body: { version: '2026-09-08' } },
      { json },
    );

    expect(customerRepository.acceptTerms).toHaveBeenCalledWith('c-1', '2026-09-08', expect.anything());
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ termsVersionAccepted: '2026-09-08' }));
  });

  // Bug real: 1º acesso (Google login) aceitando os termos ANTES de qualquer PUT
  // /customers/me — sem Customer persistido ainda, `findByIdAndUpdate` sem `upsert` sempre
  // falhava (devolvia null). Confirma que a rota resolve name/email/photoUrl do token pra cobrir
  // esse caso (mesma resolução de PUT /customers/me).
  it('AC-2 (bug real): 1º acesso sem Customer persistido resolve name/email/photoUrl do token pro upsert', async () => {
    const { customerRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['PATCH /customers/me/terms-acceptance'],
      { user: { uid: 'c-1', name: 'Ana', email: 'ana@example.com', picture: 'http://pic' }, body: { version: '2026-09-08' } },
      { json },
    );

    expect(customerRepository.acceptTerms).toHaveBeenCalledWith('c-1', '2026-09-08', {
      name: 'Ana',
      email: 'ana@example.com',
      photoUrl: 'http://pic',
    });
  });

  it('PATCH /customers/me/terms-acceptance rejeita corpo sem version', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['PATCH /customers/me/terms-acceptance'],
        { user: { uid: 'c-1' }, body: {} },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  describe('favoritos (specs/0012-favoritos)', () => {
    it('AC-3: GET /customers/me/favorites lista os favoritos do restaurante atual', async () => {
      const { favoriteRepository, routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['GET /customers/me/favorites'],
        { user: { uid: 'c-1' }, query: { restaurantId: 'r-1' } },
        { json },
      );

      expect(favoriteRepository.listByRestaurant).toHaveBeenCalledWith('c-1', 'r-1');
      expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'f-1' })]);
    });

    it('GET /customers/me/favorites rejeita sem restaurantId na query', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(
          routes['GET /customers/me/favorites'],
          { user: { uid: 'c-1' }, query: {} },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('AC-1: POST /customers/me/favorites favorita um produto pro cliente do token', async () => {
      const { favoriteRepository, routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['POST /customers/me/favorites'],
        { user: { uid: 'c-1' }, body: { restaurantId: 'r-1', productId: 'p-1' } },
        { json },
      );

      expect(favoriteRepository.add).toHaveBeenCalledWith('c-1', 'r-1', 'p-1');
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'f-1' }));
    });

    it('AC-2: DELETE /customers/me/favorites/:productId desfavorita', async () => {
      const { favoriteRepository, routes } = setup();
      const send = jest.fn();

      await runAuthenticatedChain(
        routes['DEL /customers/me/favorites/:productId'],
        { user: { uid: 'c-1' }, params: { productId: 'p-1' } },
        { send },
      );

      expect(favoriteRepository.remove).toHaveBeenCalledWith('c-1', 'p-1');
      expect(send).toHaveBeenCalledWith(204);
    });
  });

  describe('POST /customers/me/data-export (specs/0023-portabilidade-dados)', () => {
    it('AC-1: agrega perfil/endereços/pedidos/favoritos e dispara o e-mail com o JSON anexado', async () => {
      const { addressRepository, orderRepository, favoriteRepository, emailService, routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(routes['POST /customers/me/data-export'], { user: { uid: 'c-1' } }, { json });

      expect(addressRepository.listByCustomer).toHaveBeenCalledWith('c-1');
      expect(orderRepository.findManyByCustomer).toHaveBeenCalledWith('c-1');
      expect(favoriteRepository.listByCustomer).toHaveBeenCalledWith('c-1');
      expect(emailService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'ana@example.com',
          // Pedido do usuário (01/12/2026) — marca BsDelivery no assunto, nunca "mobbs".
          subject: 'Seus dados no BsDelivery',
          attachments: [
            expect.objectContaining({
              filename: 'meus-dados.json',
              content: expect.stringContaining('"pedidos"'),
            }),
          ],
        }),
      );
      expect(json).toHaveBeenCalledWith(200, { email: 'ana@example.com' });
    });

    it('AC-2: cliente sem e-mail (visitante) recebe 400 específico, sem chamar o envio', async () => {
      const { emailService, routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(buildCustomer({ email: '' })) },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /customers/me/data-export'],
          { user: { uid: 'c-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(emailService.send).not.toHaveBeenCalled();
    });

    it('cliente que começou como visitante (e-mail gravado vazio) mas logou com Google usa o e-mail do token', async () => {
      const { emailService, routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(buildCustomer({ email: '' })) },
      });

      await runAuthenticatedChain(
        routes['POST /customers/me/data-export'],
        { user: { uid: 'c-1', email: 'google@example.com' } },
        { json: jest.fn() },
      );

      expect(emailService.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'google@example.com' }));
    });

    it('AC-2: cliente sem Customer persistido e sem e-mail no token também recebe 400', async () => {
      const { emailService, routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(null) },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /customers/me/data-export'],
          { user: { uid: 'c-1', name: 'Visitante' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(emailService.send).not.toHaveBeenCalled();
    });

    it('AC-3: responde 200 imediatamente, sem esperar o envio do e-mail terminar', async () => {
      let resolveSend: (() => void) | undefined;
      const send = jest.fn().mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveSend = resolve;
          }),
      );
      const { routes } = setup({ emailService: { send } });
      const json = jest.fn();

      await runAuthenticatedChain(routes['POST /customers/me/data-export'], { user: { uid: 'c-1' } }, { json });

      // A resposta já foi dada mesmo com a promise de envio ainda pendente.
      expect(json).toHaveBeenCalledWith(200, { email: 'ana@example.com' });
      expect(resolveSend).toBeDefined();
      resolveSend!();
    });

    it('AC-4: falha no envio não propaga pro cliente (resposta já dada) e fica logada', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const send = jest.fn().mockRejectedValue(new Error('SMTP indisponível'));
      const { routes } = setup({ emailService: { send } });
      const json = jest.fn();

      await runAuthenticatedChain(routes['POST /customers/me/data-export'], { user: { uid: 'c-1' } }, { json });
      // deixa o `.catch` fire-and-forget assentar antes de checar o log.
      await new Promise((resolve) => setImmediate(resolve));

      expect(json).toHaveBeenCalledWith(200, { email: 'ana@example.com' });
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('c-1'),
        expect.any(Error),
      );
      consoleErrorSpy.mockRestore();
    });
  });

  describe('DELETE /customers/me (specs/0017-lgpd-privacidade)', () => {
    beforeEach(() => {
      (admin.auth as unknown as jest.Mock).mockReturnValue({ deleteUser: jest.fn().mockResolvedValue(undefined) });
    });

    it('AC-5: anonimiza o Customer, apaga os Address e exclui a conta no Firebase, nessa ordem', async () => {
      const { addressRepository, customerRepository, routes } = setup();
      const send = jest.fn();
      const callOrder: string[] = [];
      (customerRepository.anonymize as jest.Mock).mockImplementation(async () => {
        callOrder.push('anonymize');
      });
      (addressRepository.removeAllByCustomer as jest.Mock).mockImplementation(async () => {
        callOrder.push('removeAllByCustomer');
      });
      const deleteUser = jest.fn().mockImplementation(async () => {
        callOrder.push('deleteUser');
      });
      (admin.auth as unknown as jest.Mock).mockReturnValue({ deleteUser });

      await runAuthenticatedChain(routes['DEL /customers/me'], { user: { uid: 'c-1' } }, { send });

      expect(customerRepository.anonymize).toHaveBeenCalledWith('c-1');
      expect(addressRepository.removeAllByCustomer).toHaveBeenCalledWith('c-1');
      expect(deleteUser).toHaveBeenCalledWith('c-1');
      expect(callOrder).toEqual(['anonymize', 'removeAllByCustomer', 'deleteUser']);
      expect(send).toHaveBeenCalledWith(204);
    });
  });
});
