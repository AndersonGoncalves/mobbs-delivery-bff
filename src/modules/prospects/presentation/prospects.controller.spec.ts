import type { Request, Response, Server } from 'restify';

import { IProspectRepository } from '../domain/repositories/prospect.repository.interface';
import { PlacesGoogleQuotaError, PlacesLimitReachedError } from '../domain/places-search-limits';
import { IProspectOutreachService, ProspectBatchRefusedError } from '../domain/services/i-prospect-outreach.service';
import { ProspectSearchService } from '../domain/services/prospect-search.service';
import { ProspectsController } from './prospects.controller';

jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn().mockResolvedValue('https://s3.example.com/upload-url') }));
jest.mock('../../../shared/storage/s3-client', () => ({ s3Client: {} }));

type FakeRequest = Partial<Pick<Request, 'params' | 'query' | 'body'>>;
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => {
      routes[`GET ${path}`] = handlers;
    },
    post: (path: string, ...handlers: RouteHandler[]) => {
      routes[`POST ${path}`] = handlers;
    },
  };
  return { application: application as unknown as Server, routes };
}

// `/platform/*` passa por firebaseAuthMiddleware + platformAdminMiddleware — pula os dois,
// mesmo padrão de `platform.controller.spec.ts`.
async function runAdminChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(2)) {
    await handler(req, res);
  }
}

function buildProspect(overrides: Record<string, unknown> = {}) {
  return {
    id: 'prospect-1',
    placeId: 'place-1',
    establishmentName: 'Pizzaria do João',
    category: 'pizzaria',
    phone: '(85) 98640-4604',
    address: 'Rua A, 123',
    latitude: -3.73,
    longitude: -38.52,
    rating: 4.5,
    createdAt: '2026-10-08T12:00:00.000Z',
    ...overrides,
  };
}

const usage = { dayUsed: 3, dayLimit: 30, monthUsed: 120, monthLimit: 900 };

const runningBatch = { id: 'b-1', status: 'running' as const, total: 1, sent: 0, failures: [], startedAt: '2026-12-03T12:00:00.000Z' };

describe('ProspectsController (specs/0123-prospeccao-restaurantes-google-maps)', () => {
  function setup(
    overrides: {
      prospectSearchService?: Partial<Pick<ProspectSearchService, 'search' | 'getUsage'>>;
      prospectRepository?: Partial<IProspectRepository>;
      prospectOutreachService?: Partial<IProspectOutreachService>;
    } = {},
  ) {
    const prospectSearchService = {
      search: jest.fn().mockResolvedValue({
        items: [{ placeId: 'place-1', name: 'Pizzaria do João', address: 'Rua A, 123', phone: '(85) 98640-4604', latitude: -3.73, longitude: -38.52 }],
        isFull: false,
        usage,
      }),
      getUsage: jest.fn().mockResolvedValue(usage),
      ...overrides.prospectSearchService,
    };
    const prospectRepository: Partial<IProspectRepository> = {
      findByPlaceId: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(buildProspect()),
      listAll: jest.fn().mockResolvedValue([buildProspect()]),
      ...overrides.prospectRepository,
    };
    const prospectOutreachService: Partial<IProspectOutreachService> = {
      startBatch: jest.fn().mockResolvedValue(runningBatch),
      getBatch: jest.fn().mockReturnValue(runningBatch),
      stopBatch: jest.fn().mockReturnValue(runningBatch),
      contactAdHoc: jest.fn().mockResolvedValue(undefined),
      ...overrides.prospectOutreachService,
    };
    const platformAdminMiddleware = jest.fn(async () => {});
    const { application, routes } = buildFakeApplication();
    new ProspectsController(
      prospectSearchService as Pick<ProspectSearchService, 'search' | 'getUsage'>,
      prospectRepository as IProspectRepository,
      platformAdminMiddleware,
      prospectOutreachService as IProspectOutreachService,
    ).initializeRoutes(application);
    return { routes, prospectSearchService, prospectRepository, prospectOutreachService };
  }

  it('AC-3: GET /platform/prospects/search busca na Google Places API com o ramo mapeado certo', async () => {
    const { routes, prospectSearchService } = setup();
    const json = jest.fn();

    await runAdminChain(
      routes['GET /platform/prospects/search'],
      { query: { latitude: '-3.73', longitude: '-38.52', radiusMeters: '5000', category: 'pizzaria' } },
      { json },
    );

    expect(prospectSearchService.search).toHaveBeenCalledWith(
      { category: 'pizzaria', latitude: -3.73, longitude: -38.52, radiusMeters: 5000, query: 'Pizzaria', placesType: 'pizza_restaurant' },
      { refresh: false, expand: false },
    );
    expect(json).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ items: [expect.objectContaining({ placeId: 'place-1', phone: '(85) 98640-4604' })], usage }),
    );
  });

  it('specs/0395 REQ-1/REQ-2: repassa refresh e expand da query string ("false" continua falso)', async () => {
    const { routes, prospectSearchService } = setup();
    const query = { latitude: '-3.73', longitude: '-38.52', radiusMeters: '5000', category: 'pizzaria' };

    await runAdminChain(routes['GET /platform/prospects/search'], { query: { ...query, refresh: 'true', expand: 'false' } }, { json: jest.fn() });

    expect(prospectSearchService.search).toHaveBeenCalledWith(expect.anything(), { refresh: true, expand: false });
  });

  it.each([
    ['limite próprio do dia (REQ-3)', new PlacesLimitReachedError('day', { ...usage, dayUsed: 30 }), 'Limite de buscas do dia'],
    ['cota da Google (REQ-5)', new PlacesGoogleQuotaError(), 'cota diária da Google'],
  ])('specs/0395 AC-4/AC-7: %s responde 429 com mensagem clara', async (_label, error, message) => {
    const { routes } = setup({ prospectSearchService: { search: jest.fn().mockRejectedValue(error) } });

    await expect(
      runAdminChain(
        routes['GET /platform/prospects/search'],
        { query: { latitude: '-3.73', longitude: '-38.52', radiusMeters: '5000', category: 'pizzaria' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 429, message: expect.stringContaining(message) });
  });

  it('specs/0395 REQ-4: GET /platform/prospects/search/usage devolve o saldo do dia e do mês', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAdminChain(routes['GET /platform/prospects/search/usage'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, usage);
  });

  // REQ-8 — falha da API vira 500 com mensagem clara, não derruba a rota.
  it('AC-5: busca com falha da Google Places API responde 500 com mensagem clara', async () => {
    const { routes } = setup({
      prospectSearchService: { search: jest.fn().mockRejectedValue(new Error('GOOGLE_PLACES_API_KEY não configurada')) },
    });

    await expect(
      runAdminChain(
        routes['GET /platform/prospects/search'],
        { query: { latitude: '-3.73', longitude: '-38.52', radiusMeters: '5000', category: 'pizzaria' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 500 });
  });

  it('categoria fora da lista curada é rejeitada (400)', async () => {
    const { routes } = setup();

    await expect(
      runAdminChain(
        routes['GET /platform/prospects/search'],
        { query: { latitude: '-3.73', longitude: '-38.52', radiusMeters: '5000', category: 'floricultura' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('AC-4: POST /platform/prospects salva os itens selecionados', async () => {
    const { routes, prospectRepository } = setup();
    const json = jest.fn();

    await runAdminChain(
      routes['POST /platform/prospects'],
      {
        body: {
          items: [
            { placeId: 'place-1', establishmentName: 'Pizzaria do João', category: 'pizzaria', latitude: -3.73, longitude: -38.52 },
          ],
        },
      },
      { json },
    );

    expect(prospectRepository.create).toHaveBeenCalledWith(expect.objectContaining({ placeId: 'place-1' }));
    expect(json).toHaveBeenCalledWith(201, expect.arrayContaining([expect.objectContaining({ placeId: 'place-1' })]));
  });

  // REQ-9 — já existe por placeId: não duplica, devolve o já salvo.
  it('AC-6: salvar um prospect que já existe (mesmo placeId) não duplica', async () => {
    const { routes, prospectRepository } = setup({
      prospectRepository: { findByPlaceId: jest.fn().mockResolvedValue(buildProspect()) },
    });
    const json = jest.fn();

    await runAdminChain(
      routes['POST /platform/prospects'],
      {
        body: {
          items: [
            { placeId: 'place-1', establishmentName: 'Pizzaria do João', category: 'pizzaria', latitude: -3.73, longitude: -38.52 },
          ],
        },
      },
      { json },
    );

    expect(prospectRepository.create).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(201, [expect.objectContaining({ placeId: 'place-1' })]);
  });

  it('GET /platform/prospects lista os prospects salvos, filtrando por categoria quando informada', async () => {
    const { routes, prospectRepository } = setup();
    const json = jest.fn();

    await runAdminChain(routes['GET /platform/prospects'], { query: { category: 'pizzaria' } }, { json });

    expect(prospectRepository.listAll).toHaveBeenCalledWith('pizzaria');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'prospect-1' })]);
  });

  // AC-4/REQ-6 (specs/0124-campanha-whatsapp-prospects)
  it('POST /platform/prospects/contact começa o lote e responde 202 na hora', async () => {
    const { routes, prospectOutreachService } = setup();
    const json = jest.fn();

    await runAdminChain(
      routes['POST /platform/prospects/contact'],
      { body: { prospectIds: ['prospect-1'], message: 'Olá {nomeContato}!' } },
      { json },
    );

    expect(prospectOutreachService.startBatch).toHaveBeenCalledWith(['prospect-1'], 'Olá {nomeContato}!', undefined);
    expect(json).toHaveBeenCalledWith(202, { batch: runningBatch });
  });

  // specs/0247 AC-5
  it('POST /platform/prospects/contact com lote em andamento responde 409', async () => {
    const { routes } = setup({
      prospectOutreachService: { startBatch: jest.fn().mockRejectedValue(new ProspectBatchRefusedError('Já existe um envio em andamento.')) },
    });

    await expect(
      runAdminChain(routes['POST /platform/prospects/contact'], { body: { prospectIds: ['p-1'], message: 'Olá!' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  // specs/0247 AC-5
  it('POST /platform/prospects/contact rejeita mais de 30 contatos (400)', async () => {
    const { routes } = setup();
    const prospectIds = Array.from({ length: 31 }, (_, index) => `p-${index}`);

    await expect(
      runAdminChain(routes['POST /platform/prospects/contact'], { body: { prospectIds, message: 'Olá!' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // specs/0247 AC-4/AC-8
  it('GET contact/status e POST contact/stop devolvem o lote', async () => {
    const { routes, prospectOutreachService } = setup();
    const json = jest.fn();

    await runAdminChain(routes['GET /platform/prospects/contact/status'], {}, { json });
    await runAdminChain(routes['POST /platform/prospects/contact/stop'], {}, { json });

    expect(prospectOutreachService.stopBatch).toHaveBeenCalledTimes(1);
    expect(json).toHaveBeenNthCalledWith(1, 200, { batch: runningBatch });
    expect(json).toHaveBeenNthCalledWith(2, 200, { batch: runningBatch });
  });

  it('POST /platform/prospects/contact rejeita corpo sem nenhum prospectId (400)', async () => {
    const { routes } = setup();

    await expect(
      runAdminChain(routes['POST /platform/prospects/contact'], { body: { prospectIds: [], message: 'Olá!' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // AC-8/REQ-11 (specs/0124-campanha-whatsapp-prospects)
  it('POST /platform/prospects/contact-adhoc envia só pro número informado', async () => {
    const { routes, prospectOutreachService } = setup();
    const json = jest.fn();

    await runAdminChain(
      routes['POST /platform/prospects/contact-adhoc'],
      { body: { phone: '85999998888', message: 'Olá!' } },
      { json },
    );

    expect(prospectOutreachService.contactAdHoc).toHaveBeenCalledWith('85999998888', 'Olá!', undefined);
    expect(json).toHaveBeenCalledWith(200, { success: true });
  });

  // AC-9/REQ-11.1 — falha do envio avulso vira 500 com mensagem clara, sem travar a página.
  it('POST /platform/prospects/contact-adhoc com falha no envio responde 500 com mensagem clara', async () => {
    const { routes } = setup({
      prospectOutreachService: { contactAdHoc: jest.fn().mockRejectedValue(new Error('número inválido')) },
    });

    await expect(
      runAdminChain(
        routes['POST /platform/prospects/contact-adhoc'],
        { body: { phone: '85999998888', message: 'Olá!' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 500 });
  });

  // REQ-3 — presign da imagem opcional da mensagem, sem exigir restaurantId.
  it('POST /platform/prospects/uploads/presign devolve uploadUrl/publicUrl', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAdminChain(routes['POST /platform/prospects/uploads/presign'], { body: { filename: 'foto.jpg' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ uploadUrl: expect.any(String), publicUrl: expect.any(String) }));
  });
});
