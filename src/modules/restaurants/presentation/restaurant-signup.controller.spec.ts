import { IReferralRepository } from '../../referrals/domain/repositories/referral.repository.interface';
import type { Request, Response, Server } from 'restify';

import { IRestaurantRepository } from '../domain/repositories/restaurant.repository.interface';
import { IRestaurantOperatorRepository } from '../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IAdditionalGroupTemplateRepository } from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { IResellerRepository } from '../../resellers/domain/repositories/reseller.repository.interface';
import { IResellerClientRepository } from '../../resellers/domain/repositories/reseller-client.repository.interface';
import { RestaurantSignupController } from './restaurant-signup.controller';

type FakeRequest = Partial<Pick<Request, 'body'>> & { user?: { uid?: string; email?: string }; query?: Record<string, string> };
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  function register(method: string) {
    return (path: string, ...handlers: RouteHandler[]) => {
      routes[`${method} ${path}`] = handlers;
    };
  }
  const application = { get: register('GET'), put: register('PUT'), patch: register('PATCH'), post: register('POST'), del: register('DEL') };
  return { application: application as unknown as Server, routes };
}

// Pula `firebaseAuthMiddleware` (1º da chain, tem spec própria) — aqui o foco é o handler de
// negócio a partir do `req.user` já resolvido.
async function runAuthenticatedChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(1)) {
    await handler(req, res);
  }
}

function buildRestaurantRepository(overrides: Partial<IRestaurantRepository> = {}): IRestaurantRepository {
  return {
    findBySlug: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ id: 'r-1', name: 'Pizzaria do João', slug: 'pizzaria-do-joao' }),
    ...overrides,
  } as IRestaurantRepository;
}

function buildOperatorRepository(overrides: Partial<IRestaurantOperatorRepository> = {}): IRestaurantOperatorRepository {
  return {
    findByEmail: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({ id: 'op-1', restaurantId: 'r-1', email: 'joao@exemplo.com', role: 'dono', isActive: true, createdAt: new Date() }),
    ...overrides,
  } as IRestaurantOperatorRepository;
}

function buildMenuCategoryRepository(overrides: Partial<IMenuCategoryRepository> = {}): IMenuCategoryRepository {
  return {
    create: jest.fn().mockResolvedValue({ id: 'c-1', restaurantId: 'r-1', name: 'Pizzas', sortOrder: 0 }),
    ...overrides,
  } as IMenuCategoryRepository;
}

function buildProductRepository(overrides: Partial<IProductRepository> = {}): IProductRepository {
  return {
    create: jest.fn().mockResolvedValue({ id: 'p-1' }),
    // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-12 — seedDefaultCatalog
    // chama update() pra vincular additionalGroups no produto especial de pizzaria.
    update: jest.fn().mockResolvedValue({ id: 'p-1' }),
    ...overrides,
  } as IProductRepository;
}

function buildAdditionalGroupTemplateRepository(overrides: Partial<IAdditionalGroupTemplateRepository> = {}): IAdditionalGroupTemplateRepository {
  return {
    create: jest.fn().mockResolvedValue({ id: 'agt-1' }),
    // specs/0049-catalogo-padrao-bebidas-reais REQ-18 — seedDefaultCatalog chama update() pra
    // resolver linkedProductId nas opções de "Refri?"/"Bebidas?".
    update: jest.fn().mockResolvedValue({ id: 'agt-1' }),
    ...overrides,
  } as IAdditionalGroupTemplateRepository;
}

describe('RestaurantSignupController', () => {
  function setup(
    restaurantOverrides: Partial<IRestaurantRepository> = {},
    operatorOverrides: Partial<IRestaurantOperatorRepository> = {},
  ) {
    const referralRepository = { create: jest.fn().mockResolvedValue({ id: 'ref-1' }) } as unknown as IReferralRepository;
    const referralCodeRepository = { findCustomerIdByCode: jest.fn().mockResolvedValue(null), findByCustomerId: jest.fn(), save: jest.fn() };
    const restaurantRepository = buildRestaurantRepository(restaurantOverrides);
    const operatorRepository = buildOperatorRepository(operatorOverrides);
    const menuCategoryRepository = buildMenuCategoryRepository();
    const productRepository = buildProductRepository();
    const additionalGroupTemplateRepository = buildAdditionalGroupTemplateRepository();
    const { application, routes } = buildFakeApplication();
    const rawMaterialRepository = { create: jest.fn().mockResolvedValue({ id: 'rm-1' }) };
    // specs/0189-painel-revenda REQ-10/REQ-11.
    const resellerRepository = { findByCode: jest.fn().mockResolvedValue(null) } as unknown as IResellerRepository;
    const resellerClientRepository = { create: jest.fn().mockResolvedValue({ id: 'rc-1' }) } as unknown as IResellerClientRepository;
    // specs/0312 REQ-5.
    const signupWelcomeNotifier = { notify: jest.fn().mockResolvedValue(undefined) };
    new RestaurantSignupController(
      restaurantRepository,
      operatorRepository,
      menuCategoryRepository,
      productRepository,
      additionalGroupTemplateRepository,
      referralRepository,
      referralCodeRepository,
      rawMaterialRepository as unknown as IRawMaterialRepository,
      resellerRepository,
      resellerClientRepository,
      signupWelcomeNotifier,
    ).initializeRoutes(application);
    return {
      restaurantRepository,
      operatorRepository,
      menuCategoryRepository,
      productRepository,
      additionalGroupTemplateRepository,
      referralRepository,
      referralCodeRepository,
      resellerRepository,
      resellerClientRepository,
      signupWelcomeNotifier,
      routes,
    };
  }

  // specs/0110 REQ-4/REQ-5 — indicação de cliente do app.
  it('specs/0110 REQ-4: cadastro com ?ref= de código de cliente cria indicação pendente de R$ 100,00 pro cliente', async () => {
    const { referralCodeRepository, referralRepository, routes } = setup();
    referralCodeRepository.findCustomerIdByCode.mockImplementation(async (code: string) => (code === 'ABC123' ? 'cu-indicador' : null));

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      {
        body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' },
        query: { ref: 'abc123' },
        user: { email: 'joao@exemplo.com' },
      },
      { json: jest.fn() },
    );

    expect(referralCodeRepository.findCustomerIdByCode).toHaveBeenCalledWith('ABC123');
    expect(referralRepository.create).toHaveBeenCalledWith({
      referrerCustomerId: 'cu-indicador',
      referredRestaurantId: 'r-1',
      rewardCents: 10000,
    });
  });

  it('specs/0110 REQ-5: cadastro com código inexistente completa normalmente, sem criar indicação', async () => {
    const { referralRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, query: { ref: 'NAOEXISTE' }, user: { email: 'joao@exemplo.com' } },
      { json: jest.fn() },
    );

    expect(referralRepository.create).not.toHaveBeenCalled();
  });

  // specs/0189-painel-revenda AC-6/REQ-10.
  it('specs/0189 AC-6: cadastro com ?revenda= de um revendedor ativo cria o cliente efetivado com origem "link"', async () => {
    const { resellerRepository, resellerClientRepository, routes } = setup();
    resellerRepository.findByCode = jest.fn().mockImplementation(async (code: string) =>
      (code === 'XYZ789' ? { id: 'reseller-1', isActive: true } : null));

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      {
        body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' },
        query: { revenda: 'xyz789' },
        user: { email: 'joao@exemplo.com' },
      },
      { json: jest.fn() },
    );

    expect(resellerRepository.findByCode).toHaveBeenCalledWith('XYZ789');
    expect(resellerClientRepository.create).toHaveBeenCalledWith({ resellerId: 'reseller-1', restaurantId: 'r-1', origin: 'link' });
  });

  // specs/0189-painel-revenda AC-7/REQ-11.
  it('specs/0189 AC-7: cadastro com ?revenda= de código inexistente completa normalmente, sem criar vínculo', async () => {
    const { resellerClientRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, query: { revenda: 'NAOEXISTE' }, user: { email: 'joao@exemplo.com' } },
      { json: jest.fn() },
    );

    expect(resellerClientRepository.create).not.toHaveBeenCalled();
  });

  // plan.md decisão — revendedor inativo é tratado como "código não encontrado".
  it('specs/0189: cadastro com ?revenda= de um revendedor inativo não cria vínculo', async () => {
    const { resellerRepository, resellerClientRepository, routes } = setup();
    resellerRepository.findByCode = jest.fn().mockResolvedValue({ id: 'reseller-1', isActive: false });

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, query: { revenda: 'ABC123' }, user: { email: 'joao@exemplo.com' } },
      { json: jest.fn() },
    );

    expect(resellerClientRepository.create).not.toHaveBeenCalled();
  });

  // specs/0361 REQ-19/REQ-24 — o link do revendedor só vincula depois que o cadastro dele foi aprovado.
  it.each(['pendente', 'recusado'])('specs/0361: ?revenda= de revendedor %s não cria vínculo', async (approvalStatus) => {
    const { resellerRepository, resellerClientRepository, routes } = setup();
    resellerRepository.findByCode = jest.fn().mockResolvedValue({ id: 'reseller-1', isActive: true, approvalStatus });

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, query: { revenda: 'ABC123' }, user: { email: 'joao@exemplo.com' } },
      { json: jest.fn() },
    );

    expect(resellerClientRepository.create).not.toHaveBeenCalled();
  });

  it('AC-2: cria o restaurante e o operador dono, devolvendo restaurantId e slug', async () => {
    const { restaurantRepository, operatorRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { uid: 'uid-joao', email: 'joao@exemplo.com' } },
      { json },
    );

    expect(restaurantRepository.create).toHaveBeenCalledWith(
      // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-3 — normalizado com "55" na
      // frente antes de chegar aqui (validado no zod schema, `signupSchema`).
      expect.objectContaining({ name: 'Pizzaria do João', slug: 'pizzaria-do-joao', phone: '5511999999999', category: 'pizzaria' }),
    );
    // specs/0361 REQ-1 (AC-1) — o operador dono guarda a conta que criou a loja (`createdByUid`).
    expect(operatorRepository.create).toHaveBeenCalledWith('r-1', 'joao@exemplo.com', 'dono', 'João da Silva', undefined, undefined, 'uid-joao');
    expect(json).toHaveBeenCalledWith(201, { restaurantId: 'r-1', slug: 'pizzaria-do-joao' });
  });

  // specs/0312 AC-5 — boas-vindas no WhatsApp do dono depois da resposta do cadastro.
  it('specs/0312 AC-5: depois de criar a loja, manda as boas-vindas para o WhatsApp do dono', async () => {
    const { signupWelcomeNotifier, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(201, { restaurantId: 'r-1', slug: 'pizzaria-do-joao' });
    expect(signupWelcomeNotifier.notify).toHaveBeenCalledWith({ phone: '5511999999999', restaurantName: 'Pizzaria do João', slug: 'pizzaria-do-joao' });
  });

  it('specs/0312 AC-6: falha nas boas-vindas não muda a resposta do cadastro', async () => {
    const { signupWelcomeNotifier, routes } = setup();
    signupWelcomeNotifier.notify.mockRejectedValue(new Error('whatsapp caiu'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
      { json },
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(json).toHaveBeenCalledWith(201, { restaurantId: 'r-1', slug: 'pizzaria-do-joao' });
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  // specs/0039-onboarding-primeiro-acesso REQ-1/REQ-2/REQ-10/AC-1/AC-2/AC-8.
  // specs/0094-mensagem-boas-vindas-home REQ-2/AC-2.
  it('specs/0094: restaurante novo nasce com a mensagem de boas-vindas do tipo de negócio', async () => {
    const { restaurantRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pastelaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pastelaria' }, user: { email: 'joao@exemplo.com' } },
      { json: jest.fn() },
    );

    expect(restaurantRepository.create).toHaveBeenCalledWith(expect.objectContaining({ welcomeMessage: expect.stringContaining('à nossa pastelaria!') }));
  });

  it('AC-1/AC-2/AC-8 (specs/0039): restaurante nasce com horário 08:00-23:00 todo dia, destaques/banners/cancelar pedido/imagem à direita desligados e taxa de entrega grátis', async () => {
    const { restaurantRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
      { json },
    );

    expect(restaurantRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        businessHours: expect.arrayContaining([
          expect.objectContaining({ dayOfWeek: 'monday', isClosed: false, openTime: '08:00', closeTime: '23:00' }),
        ]),
        showHighlights: false,
        showBanners: false,
        allowCustomerCancelOrder: false,
        // specs/0326 AC-1
        productImageOnRight: true,
        deliveryFeeMode: 'free',
        deliveryFeeCents: 0,
      }),
    );
    const businessHoursArg = (restaurantRepository.create as jest.Mock).mock.calls[0][0].businessHours;
    expect(businessHoursArg).toHaveLength(7);
  });

  // Pedido explícito do usuário (11/11/2026) — restaurante nasce com a identidade visual padrão
  // da plataforma (App do cliente), em vez de primaryColor/onPrimaryColor ausentes e fundo
  // colorido (defaults do schema), até o dono configurar de verdade na retaguarda.
  // specs/0324-cor-primaria-por-ramo AC-1 — a cor primária agora é a do ramo escolhido.
  it.each([
    ['pizzaria', '#EB0031'],
    ['comida_japonesa', '#EB0031'],
    ['acai', '#7B1FA2'],
    ['sorveteria', '#C2185B'],
    ['hamburgueria', '#F57C00'],
    ['marmitaria', '#5D4037'],
    ['restaurante', '#5D4037'],
    ['pastelaria', '#3E44E8'],
    ['lanches_gerais', '#3E44E8'],
    ['doceria', '#C2185B'],
    ['emporio', '#5D4037'],
    ['espetaria', '#EB0031'],
    ['padaria', '#FFA000'],
    ['produtos_naturais', '#2E7D32'],
  ])('specs/0324 AC-1: ramo %s nasce com primaryColor %s, texto branco e fundo branco', async (businessType, primaryColor) => {
    const { restaurantRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Loja do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType }, user: { email: 'joao@exemplo.com' } },
      { json: jest.fn() },
    );

    expect(restaurantRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        primaryColor,
        onPrimaryColor: '#FFFFFF',
        useWhiteBackground: true,
      }),
    );
  });

  // specs/0249 S12 — a loja do autocadastro nasce fechada, com os dois passos de abertura pendentes.
  it('specs/0249 S12: restaurante novo nasce fechado, com endereço e horário a confirmar', async () => {
    const { restaurantRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
      { json: jest.fn() },
    );

    expect(restaurantRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        isActive: false,
        openingConfirmation: { addressConfirmedAt: null, businessHoursConfirmedAt: null },
      }),
    );
  });

  // specs/0062-confirmar-pedido-whatsapp-restaurante AC-2.
  it('AC-2: restaurante nasce com newOrderRestaurantWhatsAppTemplate já preenchido (não vazio/undefined)', async () => {
    const { restaurantRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
      { json },
    );

    const createArg = (restaurantRepository.create as jest.Mock).mock.calls[0][0];
    expect(createArg.newOrderRestaurantWhatsAppTemplate).toBeTruthy();
    expect(typeof createArg.newOrderRestaurantWhatsAppTemplate).toBe('string');
  });

  // specs/0039-onboarding-primeiro-acesso REQ-9/AC-7.
  it('AC-7 (specs/0039): cria o catálogo inicial do tipo de negócio (categoria + produtos + grupos de adicionais)', async () => {
    const { menuCategoryRepository, productRepository, additionalGroupTemplateRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
      { json },
    );

    expect(menuCategoryRepository.create).toHaveBeenCalledWith('r-1', 'Pizzas');
    expect(productRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ menuCategoryId: 'c-1', name: 'Pizza Margherita' }));
    expect(additionalGroupTemplateRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ name: 'Tamanho' }));
  });

  it('AC-3: nome repetido gera slug com sufixo numérico, sem erro pro usuário', async () => {
    const { restaurantRepository, routes } = setup({
      findBySlug: jest.fn().mockImplementation(async (slug: string) => (slug === 'pizzaria-do-joao' ? { id: 'r-0' } : null)),
      create: jest.fn().mockResolvedValue({ id: 'r-2', name: 'Pizzaria do João', slug: 'pizzaria-do-joao-2' }),
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'outro@exemplo.com' } },
      { json },
    );

    expect(restaurantRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'pizzaria-do-joao-2' }),
    );
    expect(json).toHaveBeenCalledWith(201, { restaurantId: 'r-2', slug: 'pizzaria-do-joao-2' });
  });

  it('nome que colide com um caminho reservado (ex. "Painel") gera slug com sufixo, não o reservado puro', async () => {
    const { restaurantRepository, routes } = setup({
      create: jest.fn().mockResolvedValue({ id: 'r-3', name: 'Painel', slug: 'painel-2' }),
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Painel', ownerName: 'Nome do Dono', whatsapp: '11999999999', businessType: 'lanches_gerais' }, user: { email: 'dono@exemplo.com' } },
      { json },
    );

    expect(restaurantRepository.create).toHaveBeenCalledWith(expect.objectContaining({ slug: 'painel-2' }));
  });

  it('AC-4: e-mail já vinculado a um restaurante (ativo ou não) rejeita com 409, sem criar nada', async () => {
    const { restaurantRepository, operatorRepository, routes } = setup(
      {},
      { findByEmail: jest.fn().mockResolvedValue({ id: 'op-9', restaurantId: 'r-9', email: 'joao@exemplo.com', role: 'dono', isActive: false, createdAt: new Date() }) },
    );

    await expect(
      runAuthenticatedChain(
        routes['POST /restaurants/signup'],
        { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(restaurantRepository.create).not.toHaveBeenCalled();
    expect(operatorRepository.create).not.toHaveBeenCalled();
  });

  it('rejeita com 400 quando o nome está vazio', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['POST /restaurants/signup'],
        { body: { name: '', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // specs/0332 AC-1 — "Açaí/Sorveteria" não é mais oferecido: o cadastro com o ramo antigo é recusado.
  it('specs/0332 AC-1: recusa o ramo antigo acai_sorveteria (400)', async () => {
    const { routes } = setup();
    await expect(
      runAuthenticatedChain(
        routes['POST /restaurants/signup'],
        { body: { name: 'Açaí do João', whatsapp: '11999999999', businessType: 'acai_sorveteria' }, user: { email: 'joao@exemplo.com' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // Ajuste do usuário (18/12/2026) — o nome do responsável deixou de ser pedido: sem ele, o cadastro segue e o
  // operador dono fica sem nome (a retaguarda mostra o e-mail).
  it('aceita o cadastro sem o nome do responsável', async () => {
    const { routes, operatorRepository } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/signup'],
      { body: { name: 'Pizzaria do João', whatsapp: '11999999999', businessType: 'pizzaria' }, user: { email: 'joao@exemplo.com' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ slug: 'pizzaria-do-joao' }));
    expect(operatorRepository.create).toHaveBeenCalledWith('r-1', 'joao@exemplo.com', 'dono', '', undefined, undefined, undefined);
  });

  it('rejeita com 400 quando businessType não é um dos tipos aceitos', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['POST /restaurants/signup'],
        { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'invalido' }, user: { email: 'joao@exemplo.com' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejeita com 403 quando a conta autenticada não tem e-mail', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['POST /restaurants/signup'],
        { body: { name: 'Pizzaria do João', ownerName: 'João da Silva', whatsapp: '11999999999', businessType: 'pizzaria' }, user: {} },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
