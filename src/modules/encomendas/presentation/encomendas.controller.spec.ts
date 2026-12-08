import type { Request, Response, Server } from 'restify';

import { IOperatorDraft, OperatorDraftPatch, emptyDraftPatch } from '../../operator-drafts/domain/entities/operator-draft.entity';
import { IOperatorDraftRepository } from '../../operator-drafts/domain/repositories/operator-draft.repository.interface';
import { IEncomenda } from '../domain/entities/encomenda.entity';
import { IEncomendaRepository } from '../domain/repositories/encomenda.repository.interface';
import { EncomendasController, NO_FREE_PDV_SLOT_MESSAGE } from './encomendas.controller';

type FakeRequest = Partial<Pick<Request, 'params' | 'body' | 'query'>> & {
  restaurantId?: string;
  operatorId?: string;
  operatorRole?: Request['operatorRole'];
};
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => { routes[`GET ${path}`] = handlers; },
    post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; },
    put: (path: string, ...handlers: RouteHandler[]) => { routes[`PUT ${path}`] = handlers; },
  };
  return { application: application as unknown as Server, routes };
}

// Pula firebaseAuthMiddleware + restaurantOperatorMiddleware + requireOperatorRole (3 primeiros).
async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(3)) await handler(req, res);
}

function buildItem(overrides: Record<string, unknown> = {}) {
  return { id: 'i-1', productId: 'p-1', productName: 'Bolo de chocolate', quantity: 1, unitPrice: 80, selections: [], ...overrides };
}

function buildEncomenda(overrides: Partial<IEncomenda> = {}): IEncomenda {
  return {
    id: 'enc-1',
    restaurantId: 'r-1',
    number: 7,
    customerId: 'c-1',
    customerName: 'Maria',
    customerPhone: '5585999990000',
    pickupAt: '2026-12-12T18:00:00.000Z',
    items: [buildItem()],
    notes: 'Escrever "Parabéns Ana"',
    status: 'pendente',
    createdAt: '2026-12-07T12:00:00.000Z',
    updatedAt: '2026-12-07T12:00:00.000Z',
    ...overrides,
  };
}

function buildDraft(slot: 1 | 2, overrides: Partial<IOperatorDraft> = {}): IOperatorDraft {
  return { id: `d-${slot}`, restaurantId: 'r-1', operatorId: 'op-1', slot, revision: 3, status: 'draft', updatedAt: '2026-12-07T12:00:00.000Z', ...emptyDraftPatch(), ...overrides };
}

function setup(overrides: {
  encomendaRepository?: Partial<IEncomendaRepository>;
  drafts?: Partial<Record<1 | 2, IOperatorDraft>>;
  saveOk?: boolean;
} = {}) {
  const encomendaRepository: Partial<IEncomendaRepository> = {
    listByRestaurant: jest.fn().mockResolvedValue([buildEncomenda()]),
    findById: jest.fn().mockResolvedValue(buildEncomenda()),
    create: jest.fn().mockImplementation(async (_restaurantId, input) => buildEncomenda(input)),
    updatePending: jest.fn().mockImplementation(async (_id, input) => buildEncomenda(input)),
    cancelPending: jest.fn().mockResolvedValue(buildEncomenda({ status: 'cancelada' })),
    ...overrides.encomendaRepository,
  };
  const drafts = { 1: buildDraft(1), 2: buildDraft(2), ...overrides.drafts };
  const operatorDraftRepository: Partial<IOperatorDraftRepository> = {
    findOrCreate: jest.fn().mockImplementation(async (_r: string, _o: string, slot: 1 | 2) => drafts[slot]),
    save: jest.fn().mockImplementation(async (_r: string, _o: string, slot: 1 | 2, _rev: number, patch: OperatorDraftPatch) => ({
      ok: overrides.saveOk ?? true,
      draft: { ...drafts[slot], ...patch },
    })),
  };
  const { application, routes } = buildFakeApplication();
  new EncomendasController(
    encomendaRepository as IEncomendaRepository,
    operatorDraftRepository as IOperatorDraftRepository,
    async () => {},
  ).initializeRoutes(application);
  return { routes, encomendaRepository, operatorDraftRepository };
}

const baseReq = { restaurantId: 'r-1', operatorId: 'op-1' };
const validBody = {
  customerId: 'c-1',
  customerName: 'Maria',
  customerPhone: '(85) 99999-0000',
  pickupAt: '2026-12-12T18:00:00.000Z',
  items: [buildItem()],
  notes: '',
};

describe('EncomendasController (specs/0250-encomendas)', () => {
  it('AC-1: dono, gerente e caixa acessam; garçom, motoboy e cozinha recebem 403', async () => {
    const { routes } = setup();
    const roleGuard = routes['GET /restaurants/me/encomendas'][2];
    for (const role of ['dono', 'gerente', 'financeiro'] as const) {
      await expect(roleGuard({ operatorRole: role }, { json: jest.fn() })).resolves.toBeUndefined();
    }
    for (const role of ['garcom', 'motoboy', 'cozinha'] as const) {
      await expect(roleGuard({ operatorRole: role }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it('AC-4: lista do restaurante do operador, filtrando pela situação', async () => {
    const { routes, encomendaRepository } = setup();
    const json = jest.fn();
    await runOperatorChain(routes['GET /restaurants/me/encomendas'], { ...baseReq, query: { status: 'pendente' } }, { json });
    expect(encomendaRepository.listByRestaurant).toHaveBeenCalledWith('r-1', 'pendente');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'enc-1' })]);
  });

  it('AC-2/AC-11: cria com telefone normalizado e o operador que registrou; observação vazia não é gravada', async () => {
    const { routes, encomendaRepository } = setup();
    const json = jest.fn();
    await runOperatorChain(routes['POST /restaurants/me/encomendas'], { ...baseReq, body: validBody }, { json });
    expect(encomendaRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({ customerName: 'Maria', customerPhone: '5585999990000', notes: undefined, items: [expect.objectContaining({ productId: 'p-1' })] }),
      'op-1',
    );
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ number: 7 }));
  });

  it.each([
    ['sem telefone', { customerPhone: '' }],
    ['sem nome', { customerName: ' ' }],
    ['sem retirada', { pickupAt: '' }],
    ['sem item', { items: [] }],
  ])('AC-2: recusa com 400 %s', async (_label, patch) => {
    const { routes, encomendaRepository } = setup();
    await expect(
      runOperatorChain(routes['POST /restaurants/me/encomendas'], { ...baseReq, body: { ...validBody, ...patch } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(encomendaRepository.create).not.toHaveBeenCalled();
  });

  it('AC-6: alterar ou cancelar encomenda que não está pendente responde 409', async () => {
    const { routes } = setup({ encomendaRepository: { updatePending: jest.fn().mockResolvedValue(null), cancelPending: jest.fn().mockResolvedValue(null) } });
    await expect(
      runOperatorChain(routes['PUT /restaurants/me/encomendas/:id'], { ...baseReq, params: { id: 'enc-1' }, body: validBody }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      runOperatorChain(routes['POST /restaurants/me/encomendas/:id/cancel'], { ...baseReq, params: { id: 'enc-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('cancelar encomenda pendente devolve a encomenda cancelada', async () => {
    const { routes, encomendaRepository } = setup();
    const json = jest.fn();
    await runOperatorChain(routes['POST /restaurants/me/encomendas/:id/cancel'], { ...baseReq, params: { id: 'enc-1' } }, { json });
    expect(encomendaRepository.cancelPending).toHaveBeenCalledWith('enc-1');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'cancelada' }));
  });

  it('encomenda de outro restaurante é 404', async () => {
    const { routes } = setup({ encomendaRepository: { findById: jest.fn().mockResolvedValue(buildEncomenda({ restaurantId: 'r-2' })) } });
    await expect(
      runOperatorChain(routes['POST /restaurants/me/encomendas/:id/convert'], { ...baseReq, params: { id: 'enc-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  describe('POST .../convert (REQ-7/REQ-9)', () => {
    it('AC-7: grava o primeiro espaço vazio como balcão com cliente, itens, observação e vínculo', async () => {
      const { routes, operatorDraftRepository } = setup({ drafts: { 1: buildDraft(1, { items: [buildItem()] }) } });
      const json = jest.fn();
      await runOperatorChain(routes['POST /restaurants/me/encomendas/:id/convert'], { ...baseReq, params: { id: 'enc-1' } }, { json });
      expect(operatorDraftRepository.save).toHaveBeenCalledWith('r-1', 'op-1', 2, 3, expect.objectContaining({
        modality: 'counter',
        customerId: 'c-1',
        customerName: 'Maria',
        customerPhone: '5585999990000',
        items: [expect.objectContaining({ productId: 'p-1' })],
        notes: 'Encomenda nº 7 — Escrever "Parabéns Ana"',
        encomendaId: 'enc-1',
      }));
      expect(json).toHaveBeenCalledWith(200, { slot: 2 });
    });

    it('AC-9: encomenda já num espaço do operador reabre o mesmo, sem gravar de novo', async () => {
      const { routes, operatorDraftRepository } = setup({ drafts: { 2: buildDraft(2, { items: [buildItem()], encomendaId: 'enc-1' }) } });
      const json = jest.fn();
      await runOperatorChain(routes['POST /restaurants/me/encomendas/:id/convert'], { ...baseReq, params: { id: 'enc-1' } }, { json });
      expect(operatorDraftRepository.save).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, { slot: 2 });
    });

    it('AC-9: com os dois espaços em uso responde 409 com a orientação', async () => {
      const { routes } = setup({ drafts: { 1: buildDraft(1, { customerName: 'João' }), 2: buildDraft(2, { items: [buildItem()] }) } });
      await expect(
        runOperatorChain(routes['POST /restaurants/me/encomendas/:id/convert'], { ...baseReq, params: { id: 'enc-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409, message: NO_FREE_PDV_SLOT_MESSAGE });
    });

    it('espaço alterado entre a leitura e a escrita (conflito) também cai no 409', async () => {
      const { routes } = setup({ saveOk: false });
      await expect(
        runOperatorChain(routes['POST /restaurants/me/encomendas/:id/convert'], { ...baseReq, params: { id: 'enc-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });

    it('AC-6: encomenda convertida ou cancelada não converte (409)', async () => {
      const { routes, operatorDraftRepository } = setup({ encomendaRepository: { findById: jest.fn().mockResolvedValue(buildEncomenda({ status: 'convertida' })) } });
      await expect(
        runOperatorChain(routes['POST /restaurants/me/encomendas/:id/convert'], { ...baseReq, params: { id: 'enc-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(operatorDraftRepository.findOrCreate).not.toHaveBeenCalled();
    });
  });
});
