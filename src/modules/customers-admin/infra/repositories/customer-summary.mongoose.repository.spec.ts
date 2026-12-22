import { CustomerModel } from '../../../customers/infra/models/customer.mongoose.model';
import { OrderModel } from '../../../orders/infra/models/order.mongoose.model';
import { CUSTOMER_PLACED_ORDER, CustomerSummaryMongooseRepository } from './customer-summary.mongoose.repository';

// Achado de auditoria pré-produção (31/10/2026) — "customers-summary sem paginação, agrega o
// histórico inteiro": `listByRestaurantPage` é um método NOVO, separado de `listByRestaurant`
// (sem teste dedicado aqui — comportamento inalterado), que pagina de verdade no servidor.
describe('CustomerSummaryMongooseRepository.listByRestaurantPage (achado de auditoria 2026-10-31)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('pagina no servidor via $facet (skip/limit) e devolve o total real, não o total da página', async () => {
    const aggregateSpy = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([
      {
        items: [
          { customerId: 'c-1', name: 'Maria', phone: '5511999990000', totalOrders: 3, totalSpent: 150.5, lastOrderAt: new Date('2026-09-01T12:00:00.000Z'), allowedPaymentMethods: undefined },
        ],
        totalCount: [{ count: 137 }],
      },
    ] as never);
    const repository = new CustomerSummaryMongooseRepository();

    const result = await repository.listByRestaurantPage('r-1', { skip: 25, limit: 25 });

    expect(aggregateSpy).toHaveBeenCalledTimes(1);
    const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Array<Record<string, unknown>>;
    expect(pipeline[0]).toEqual({ $match: { restaurantId: 'r-1' } });
    const facetStage = pipeline.find((stage) => '$facet' in stage) as { $facet: { items: unknown[] } };
    expect(facetStage.$facet.items).toEqual([{ $skip: 25 }, { $limit: 25 }]);
    expect(result.total).toBe(137);
    expect(result.items).toEqual([
      { customerId: 'c-1', name: 'Maria', phone: '5511999990000', totalOrders: 3, totalSpent: 150.5, lastOrderAt: '2026-09-01T12:00:00.000Z', allowedPaymentMethods: undefined },
    ]);
  });

  // Achado real (02/11/2026, produção) — o `$group` final da combinação pedidos+cadastro manual
  // só deixa `customerId` disponível como `_id` (semântica real do Mongo, que este teste não
  // reproduz por rodar sobre um mock de `aggregate` — só o pipeline em si é verificado aqui); sem
  // reprojetar de volta, toda linha chegava à retaguarda sem id e o DataGrid quebrava (MUI X erro
  // #85). Este teste garante que o `$project` de reprojeção continua logo depois do `$group`.
  it('reprojeta customerId (de volta de _id) logo após o $group final de combinação', async () => {
    const aggregateSpy = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([{ items: [], totalCount: [] }] as never);
    const repository = new CustomerSummaryMongooseRepository();

    await repository.listByRestaurantPage('r-1', { skip: 0, limit: 25 });

    const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Array<Record<string, unknown>>;
    // Dois `$group` existem no pipeline (um bem no início, agregando pedidos por cliente) — este
    // aqui é especificamente o ÚLTIMO, que combina pedidos+cadastro manual após o `$unionWith`
    // (só ele tem `name`/`allowedPaymentMethods` como acumuladores).
    const groupIndex = pipeline.findIndex((stage) => (stage as { $group?: { name?: unknown } }).$group?.name !== undefined);
    expect(groupIndex).toBeGreaterThanOrEqual(0);
    const nextStage = pipeline[groupIndex + 1] as { $project?: Record<string, unknown> };
    expect(nextStage.$project).toMatchObject({ customerId: '$_id' });
  });

  it('sem nenhum resultado (restaurante sem clientes), devolve lista vazia e total 0', async () => {
    jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([] as never);
    const repository = new CustomerSummaryMongooseRepository();

    const result = await repository.listByRestaurantPage('r-1', { skip: 0, limit: 25 });

    expect(result).toEqual({ items: [], total: 0 });
  });

  it('repassa o filtro de busca (nome/telefone) pro $match do pipeline combinado', async () => {
    const aggregateSpy = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([{ items: [], totalCount: [] }] as never);
    const repository = new CustomerSummaryMongooseRepository();

    await repository.listByRestaurantPage('r-1', { skip: 0, limit: 25 }, 'Maria');

    const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Array<Record<string, unknown>>;
    const searchStage = pipeline.find((stage) => {
      const match = (stage as { $match?: { $or?: unknown } }).$match;
      return !!match?.$or;
    }) as { $match: { $or: Array<{ name?: RegExp; phone?: RegExp }> } };
    expect(searchStage.$match.$or[0].name?.source).toBe('Maria');
  });

  it('une a fonte de pedidos com a de clientes cadastrados manualmente (createdByRestaurantId) via $unionWith', async () => {
    const aggregateSpy = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([{ items: [], totalCount: [] }] as never);
    const repository = new CustomerSummaryMongooseRepository();

    await repository.listByRestaurantPage('r-1', { skip: 0, limit: 25 });

    const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Array<Record<string, unknown>>;
    const unionStage = pipeline.find((stage) => '$unionWith' in stage) as {
      $unionWith: { coll: string; pipeline: Array<{ $match?: Record<string, unknown> }> };
    };
    expect(unionStage.$unionWith.coll).toBe('customer');
    // specs/0229 REQ-6 — criado por este restaurante OU só vinculado a ele.
    expect(unionStage.$unionWith.pipeline[0].$match).toEqual({ $or: [{ createdByRestaurantId: 'r-1' }, { linkedRestaurantIds: 'r-1' }] });
  });
});

describe('CustomerSummaryMongooseRepository — cancelado fora dos totais (QA B11)', () => {
  afterEach(() => jest.restoreAllMocks());

  const from = new Date('2026-12-01T00:00:00.000Z');
  const to = new Date('2026-12-31T00:00:00.000Z');
  const notCancelled = { $ne: ['$status', 'cancelado'] };
  const inPeriod = { $and: [notCancelled, { $gte: ['$createdAt', from] }, { $lte: ['$createdAt', to] }] };

  const methods = {
    listByRestaurant: (f?: Date, t?: Date) => new CustomerSummaryMongooseRepository().listByRestaurant('r-1', undefined, f, t),
    listByRestaurantPage: (f?: Date, t?: Date) =>
      new CustomerSummaryMongooseRepository().listByRestaurantPage('r-1', { skip: 0, limit: 25 }, undefined, f, t),
  };

  describe.each(Object.entries(methods))('%s', (_name, run) => {
    it.each([
      ['sem período', undefined, undefined, notCancelled],
      ['com período', from, to, inPeriod],
    ])('%s: só soma pedido não cancelado, sem tirar o cliente da lista', async (_label, f, t, condition) => {
      const aggregateSpy = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([] as never);
      jest.spyOn(CustomerModel, 'find').mockReturnValue({ lean: async () => [] } as never);

      await run(f, t);

      const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Array<Record<string, unknown>>;
      expect(pipeline[0]).toEqual({ $match: { restaurantId: 'r-1' } });
      expect(pipeline[1]).toEqual({
        $group: {
          _id: '$customerId',
          totalOrders: { $sum: { $cond: [condition, 1, 0] } },
          totalSpent: { $sum: { $cond: [condition, '$total', 0] } },
          lastOrderAt: { $max: '$createdAt' },
          // specs/0361 REQ-13 — marca se algum pedido foi feito pelo próprio cliente.
          customerPlaced: CUSTOMER_PLACED_ORDER,
        },
      });
    });
  });
});

// specs/0016 REQ-5 (QA B16, 04/12/2026) — mesmo telefone em vários cadastros vira uma linha só. O mock de `aggregate`
// não executa o pipeline (a agregação foi conferida num Mongo real descartável, ver tasks.md T015); aqui só o contrato.
describe('QA B16: uma linha por telefone', () => {
  afterEach(() => jest.restoreAllMocks());

  it('listByRestaurantPage agrupa por telefone depois de combinar pedidos e cadastro manual, e devolve os ids juntados', async () => {
    const aggregateSpy = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([
      {
        items: [{ customerId: 'a2', customerIds: ['a2', 'a1'], name: 'QA Fidelidade A', phone: '5511900004402', totalOrders: 3, totalSpent: 126, lastOrderAt: new Date('2026-12-04T11:16:49.000Z') }],
        totalCount: [{ count: 1 }],
      },
    ] as never);

    const result = await new CustomerSummaryMongooseRepository().listByRestaurantPage('r-1', { skip: 0, limit: 25 });

    const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Array<Record<string, { _id?: unknown }>>;
    const unionIndex = pipeline.findIndex((stage) => '$unionWith' in stage);
    const phoneGroupIndex = pipeline.findIndex((stage) => '$group' in stage && JSON.stringify(stage.$group._id).includes('tel:'));
    expect(phoneGroupIndex).toBeGreaterThan(unionIndex);
    expect(result.items[0]).toMatchObject({ customerId: 'a2', mergedCustomerIds: ['a2', 'a1'], totalOrders: 3, totalSpent: 126 });
  });

  it('listByRestaurant: cadastro manual com o telefone de quem já pediu entra na mesma linha, não numa nova', async () => {
    jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([
      { customerId: 'a2', customerIds: ['a2'], totalOrders: 2, totalSpent: 120, lastOrderAt: new Date('2026-12-04T11:16:49.000Z'), customer: { name: 'QA Fidelidade A', phone: '5511900004402' } },
    ] as never);
    jest.spyOn(CustomerModel, 'find').mockReturnValue({
      lean: () => Promise.resolve([{ _id: 'm1', name: 'Manual', phone: '5511900004402' }, { _id: 'm2', name: 'Outro', phone: '5585900000000' }]),
    } as never);

    const result = await new CustomerSummaryMongooseRepository().listByRestaurant('r-1');

    expect(result.map((row) => row.customerId)).toEqual(['a2', 'm2']);
    expect(result[0].mergedCustomerIds).toEqual(['a2', 'm1']);
  });
});

// specs/0361 REQ-13 — cliente só vinculado (sem pedido aqui, cadastro de outra loja/do app): a lista
// mostra o nome que a loja digitou, nunca o do cadastro.
describe('specs/0361 REQ-13: nome de cliente só vinculado na lista', () => {
  afterEach(() => jest.restoreAllMocks());

  it('listByRestaurant: criado aqui mostra o nome do cadastro; só vinculado, o nome digitado (ou "Cliente vinculado")', async () => {
    jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([] as never);
    const find = jest.spyOn(CustomerModel, 'find').mockReturnValue({
      lean: () =>
        Promise.resolve([
          { _id: 'own', name: 'Criado aqui', phone: '5511900000001', createdByRestaurantId: 'r-1' },
          { _id: 'app', name: 'Nome Real do App', phone: '5511900000002', linkedRestaurantIds: ['r-1'], linkedRestaurantNames: { 'r-1': 'Digitado' } },
          { _id: 'old', name: 'Nome Real Antigo', phone: '5511900000003', createdByRestaurantId: 'r-outra', linkedRestaurantIds: ['r-1'] },
        ]),
    } as never);

    const result = await new CustomerSummaryMongooseRepository().listByRestaurant('r-1', 'dig');

    expect(result.map((row) => row.name).sort()).toEqual(['Cliente vinculado', 'Criado aqui', 'Digitado']);
    // A busca por nome só olha o nome do cadastro no que a loja criou; no só vinculado, o nome digitado.
    const query = (find.mock.calls as unknown as Array<[{ $and: Array<Record<string, unknown>> }]>)[0][0];
    expect(query.$and[1]).toEqual({
      $or: [{ createdByRestaurantId: 'r-1', name: /dig/i }, { 'linkedRestaurantNames.r-1': /dig/i }, { phone: /dig/i }],
    });
  });

  it('listByRestaurantPage: o $unionWith projeta o nome digitado para quem só vinculou', async () => {
    const aggregateSpy = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([{ items: [], totalCount: [] }] as never);

    await new CustomerSummaryMongooseRepository().listByRestaurantPage('r-1', { skip: 0, limit: 25 });

    const pipeline = aggregateSpy.mock.calls[0][0] as unknown as Array<Record<string, unknown>>;
    const unionStage = pipeline.find((stage) => '$unionWith' in stage) as {
      $unionWith: { pipeline: Array<{ $project?: Record<string, unknown> }> };
    };
    expect(unionStage.$unionWith.pipeline[1].$project?.name).toEqual({
      $cond: [
        { $or: [{ $eq: [0, 1] }, { $eq: ['$createdByRestaurantId', 'r-1'] }, { $eq: ['$_id', 'table-customer-r-1'] }] },
        '$name',
        { $ifNull: [{ $getField: { field: { $literal: 'r-1' }, input: '$linkedRestaurantNames' } }, 'Cliente vinculado'] },
      ],
    });
  });
});

describe('specs/0361 REQ-13: pedido feito pelo próprio cliente (CUSTOMER_PLACED_ORDER)', () => {
  it('só conta pedido sem source, sem operatorId e fora de mesa', () => {
    expect(CUSTOMER_PLACED_ORDER.$max.$cond[0]).toEqual({
      $and: [
        { $eq: [{ $ifNull: ['$source', null] }, null] },
        { $eq: [{ $ifNull: ['$operatorId', null] }, null] },
        { $ne: ['$orderType', 'table'] },
      ],
    });
  });
});
