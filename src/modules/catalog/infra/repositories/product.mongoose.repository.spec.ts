import { IProductAdditionalGroup, IProductAdditionalGroupInput, IProductAdditionalOption } from '../../domain/entities/product.entity';
import { IPromotion } from '../../../promotions/domain/entities/promotion.entity';
import { IPromotionRepository } from '../../../promotions/domain/repositories/promotion.repository.interface';
import { ProductModel } from '../models/product.mongoose.model';
import { RawMaterialModel } from '../../../raw-materials/infra/models/raw-material.mongoose.model';
import { AdditionalGroupTemplateModel } from '../../../additional-group-templates/infra/models/additional-group-template.mongoose.model';
import {
  AdditionalGroupTemplateLeanDocument,
  ProductMongooseRepository,
  resolveGroup,
  resolveOptionLinkedProduct,
  resolveOptionLinkedRawMaterial,
  splitClearedFiscalCodes,
  syncPrimaryImage,
} from './product.mongoose.repository';

function buildLinkedProduct(overrides: Partial<{ _id: string; name: string; imageUrl?: string; price: number; description?: string; tracksStock?: boolean; stockQuantity?: number }> = {}) {
  return { _id: 'prod-coca', name: 'Coca-Cola 1L', price: 10, ...overrides };
}

function buildPromotion(overrides: Partial<IPromotion> = {}): IPromotion {
  return {
    id: 'promo-1',
    restaurantId: 'r-1',
    name: 'Promoção',
    discountPercentage: 20,
    productIds: ['prod-coca'],
    isActive: true,
    startDate: '2026-09-01T00:00:00.000Z',
    endDate: '2026-09-30T23:59:59.000Z',
    createdAt: '2026-08-25T00:00:00.000Z',
    ...overrides,
  };
}

function buildGroup(overrides: Partial<IProductAdditionalGroup> = {}): IProductAdditionalGroup {
  return {
    id: 'g-1',
    productId: 'p-1',
    name: 'BORDAS (snapshot antigo)',
    type: 'adicionar',
    required: false,
    minSelections: 0,
    maxSelections: 1,
    options: [{ id: 'o-old', groupId: 'g-1', name: 'Opção antiga', priceDelta: 99 }],
    ...overrides,
  };
}

function buildTemplate(overrides: Partial<AdditionalGroupTemplateLeanDocument> = {}): AdditionalGroupTemplateLeanDocument {
  return {
    _id: 'tpl-1',
    name: 'BORDAS',
    type: 'adicionar',
    required: true,
    minSelections: 1,
    maxSelections: 1,
    options: [{ id: 'o-1', name: 'Catupiry', priceDelta: 8 }],
    ...overrides,
  };
}

describe('resolveGroup (specs/0025-adicionais-reutilizaveis-remocao REQ-3)', () => {
  it('AC-2/AC-3: grupo sem templateId volta inalterado (grupo inline comum)', () => {
    const group = buildGroup({ templateId: undefined });

    expect(resolveGroup(group, new Map())).toBe(group);
  });

  it('AC-2/AC-3: grupo com templateId resolve pros dados ATUAIS do template, não pro snapshot salvo', () => {
    const group = buildGroup({ templateId: 'tpl-1', name: 'nome antigo qualquer' });
    const template = buildTemplate();
    const templatesById = new Map([['tpl-1', template]]);

    const resolved = resolveGroup(group, templatesById);

    expect(resolved.name).toBe('BORDAS');
    expect(resolved.required).toBe(true);
    expect(resolved.minSelections).toBe(1);
    expect(resolved.maxSelections).toBe(1);
    expect(resolved.options).toEqual([{ id: 'o-1', groupId: 'g-1', name: 'Catupiry', priceDelta: 8, rawMaterialId: undefined }]);
  });

  it('AC-2/AC-3: mantém id/productId/templateId do grupo do produto, nunca os do template', () => {
    const group = buildGroup({ id: 'g-do-produto', productId: 'p-do-produto', templateId: 'tpl-1' });
    const templatesById = new Map([['tpl-1', buildTemplate()]]);

    const resolved = resolveGroup(group, templatesById);

    expect(resolved.id).toBe('g-do-produto');
    expect(resolved.productId).toBe('p-do-produto');
    expect(resolved.templateId).toBe('tpl-1');
  });

  it('template desativado ainda resolve normalmente (isActive não é checado aqui — REQ-4 só impede novos vínculos)', () => {
    const group = buildGroup({ templateId: 'tpl-1' });
    const templatesById = new Map([['tpl-1', buildTemplate({ name: 'BORDAS (template desativado)' })]]);

    expect(resolveGroup(group, templatesById).name).toBe('BORDAS (template desativado)');
  });

  it('template apagado/não encontrado mantém o último snapshot conhecido, sem quebrar', () => {
    const group = buildGroup({ templateId: 'tpl-apagado' });

    expect(resolveGroup(group, new Map())).toBe(group);
  });

  // specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login REQ-3 — corrige
  // `specs/0029` REQ-3: a foto é de cada opção (resolvida do template atual), não do grupo.
  it('imageUrl de cada opção também é resolvida do template atual, não do snapshot salvo', () => {
    const group = buildGroup({ templateId: 'tpl-1' });
    const template = buildTemplate({ options: [{ id: 'o-1', name: 'Catupiry', priceDelta: 8, imageUrl: 'https://cdn.example.com/catupiry.png' }] });

    const resolved = resolveGroup(group, new Map([['tpl-1', template]]));

    expect(resolved.options[0].imageUrl).toBe('https://cdn.example.com/catupiry.png');
  });

  it('grupo type "remover" resolvido também vem do template (não do snapshot)', () => {
    const group = buildGroup({ templateId: 'tpl-1', type: 'adicionar' });
    const template = buildTemplate({
      type: 'remover',
      options: [{ id: 'o-1', name: 'Cebola', priceDelta: 0 }],
    });

    const resolved = resolveGroup(group, new Map([['tpl-1', template]]));

    expect(resolved.type).toBe('remover');
    expect(resolved.options[0].priceDelta).toBe(0);
  });
});

function buildOption(overrides: Partial<IProductAdditionalOption> = {}): IProductAdditionalOption {
  return { id: 'o-1', groupId: 'g-1', name: 'nome digitado na hora do vínculo', priceDelta: 3.5, ...overrides };
}

describe('resolveOptionLinkedProduct (specs/0041-item-adicional-vinculado-produto REQ-3)', () => {
  it('AC-4: opção sem linkedProductId volta inalterada', () => {
    const option = buildOption({ linkedProductId: undefined });

    expect(resolveOptionLinkedProduct(option, new Map())).toBe(option);
  });

  it('AC-4: opção com linkedProductId resolve name do produto vinculado ATUAL, não do snapshot salvo', () => {
    const option = buildOption({ linkedProductId: 'prod-coca', name: 'nome antigo', imageUrl: 'https://cdn.example.com/propria.png' });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ imageUrl: 'https://cdn.example.com/coca.png' })]]);

    const resolved = resolveOptionLinkedProduct(option, productsById);

    expect(resolved.name).toBe('Coca-Cola 1L');
  });

  // specs/0056-preco-adicional-vinculado-sincroniza-produto (follow-up) — bug real: diferente de
  // name/priceDelta, imageUrl NÃO é forçado a partir do produto vinculado na leitura — senão uma
  // foto própria enviada pelo operador pra opção seria descartada no próximo carregamento.
  it('imageUrl NÃO é sobrescrito pelo produto vinculado — mantém a foto própria salva na opção', () => {
    const option = buildOption({ linkedProductId: 'prod-coca', imageUrl: 'https://cdn.example.com/propria.png' });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ imageUrl: 'https://cdn.example.com/coca.png' })]]);

    expect(resolveOptionLinkedProduct(option, productsById).imageUrl).toBe('https://cdn.example.com/propria.png');
  });

  it('opção vinculada sem imageUrl própria continua sem imagem (não herda a do produto)', () => {
    const option = buildOption({ linkedProductId: 'prod-coca', imageUrl: undefined });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ imageUrl: 'https://cdn.example.com/coca.png' })]]);

    expect(resolveOptionLinkedProduct(option, productsById).imageUrl).toBeUndefined();
  });

  // specs/0044-promocoes-produtos (follow-up) — "opção B": priceDelta de uma opção vinculada
  // nunca é digitado nem persistido (schema garante isso), é sempre resolvido a partir do
  // `price` ATUAL do produto vinculado — nunca do que estava salvo na opção antes do vínculo.
  it('priceDelta é resolvido a partir do price do produto vinculado, nunca do valor antigo salvo na opção', () => {
    const option = buildOption({ linkedProductId: 'prod-coca', priceDelta: undefined });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ price: 12 })]]);

    expect(resolveOptionLinkedProduct(option, productsById).priceDelta).toBe(12);
  });

  // specs/0044-promocoes-produtos REQ-8/AC-8.
  it('AC-8: produto vinculado com promoção ativa desconta o priceDelta resolvido a partir do price atual', () => {
    const option = buildOption({ linkedProductId: 'prod-coca', priceDelta: undefined });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ price: 10 })]]);
    const promotionsByProductId = new Map([['prod-coca', buildPromotion({ discountPercentage: 20 })]]);

    const resolved = resolveOptionLinkedProduct(option, productsById, promotionsByProductId);

    expect(resolved.priceDelta).toBe(8);
  });

  it('produto vinculado sem promoção ativa resolve priceDelta = price do produto, sem desconto', () => {
    const option = buildOption({ linkedProductId: 'prod-coca', priceDelta: undefined });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ price: 10 })]]);
    const promotionsByProductId = new Map([['prod-guarana', buildPromotion({ productIds: ['prod-guarana'] })]]);

    expect(resolveOptionLinkedProduct(option, productsById, promotionsByProductId).priceDelta).toBe(10);
  });

  it('AC-8: desconto de opção vinculada também resolve recursivamente dentro de nestedAdditionalGroups', () => {
    const option = buildOption({
      linkedProductId: undefined,
      nestedAdditionalGroups: [
        {
          id: 'g-nested',
          productId: 'p-1',
          name: 'Bebidas do combo',
          type: 'adicionar',
          required: false,
          minSelections: 0,
          maxSelections: 1,
          options: [buildOption({ id: 'o-nested', linkedProductId: 'prod-coca', priceDelta: undefined })],
        },
      ],
    });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ price: 10 })]]);
    const promotionsByProductId = new Map([['prod-coca', buildPromotion({ discountPercentage: 20 })]]);

    const resolved = resolveOptionLinkedProduct(option, productsById, promotionsByProductId);

    expect(resolved.nestedAdditionalGroups?.[0].options[0].priceDelta).toBe(8);
  });

  // specs/0087-descricao-adicional-vinculado — mesmo raciocínio de name/priceDelta: description é
  // sempre a ATUAL do produto vinculado, nunca digitada/persistida na opção.
  // Descrição copiada/editada no próprio item do grupo tem prioridade sobre a do produto vinculado.
  it('descrição própria da opção vence a do produto vinculado', () => {
    const option = buildOption({ linkedProductId: 'prod-coca', description: 'Refri gelado, sem gelo' });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ description: 'Lata 350ml, gelada' })]]);

    expect(resolveOptionLinkedProduct(option, productsById).description).toBe('Refri gelado, sem gelo');
  });

  it('specs/0087: description é resolvida a partir do produto vinculado ATUAL', () => {
    const option = buildOption({ linkedProductId: 'prod-coca' });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ description: 'Lata 350ml, gelada' })]]);

    expect(resolveOptionLinkedProduct(option, productsById).description).toBe('Lata 350ml, gelada');
  });

  it('specs/0087: produto vinculado sem description resolve undefined (nunca herda a description antiga da opção)', () => {
    const option = buildOption({ linkedProductId: 'prod-coca' });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ description: undefined })]]);

    expect(resolveOptionLinkedProduct(option, productsById).description).toBeUndefined();
  });

  it('produto vinculado apagado/não encontrado mantém o último snapshot conhecido, sem quebrar', () => {
    const option = buildOption({ linkedProductId: 'prod-apagado', name: 'Coca-Cola 1L (snapshot)' });

    const resolved = resolveOptionLinkedProduct(option, new Map());

    expect(resolved.name).toBe('Coca-Cola 1L (snapshot)');
  });

  it('specs/0108: opção de produto vinculado sem saldo recebe stockAvailable false', () => {
    const option = buildOption({ linkedProductId: 'prod-coca' });
    const productsById = new Map([['prod-coca', buildLinkedProduct({ tracksStock: true, stockQuantity: 0 })]]);

    expect(resolveOptionLinkedProduct(option, productsById).stockAvailable).toBe(false);
  });

  it('resolve recursivamente dentro de nestedAdditionalGroups (produto composto)', () => {
    const option = buildOption({
      linkedProductId: undefined,
      nestedAdditionalGroups: [
        {
          id: 'g-nested',
          productId: 'p-1',
          name: 'Bebidas do combo',
          type: 'adicionar',
          required: false,
          minSelections: 0,
          maxSelections: 1,
          options: [buildOption({ id: 'o-nested', linkedProductId: 'prod-coca', name: 'antigo' })],
        },
      ],
    });
    const productsById = new Map([['prod-coca', buildLinkedProduct()]]);

    const resolved = resolveOptionLinkedProduct(option, productsById);

    expect(resolved.nestedAdditionalGroups?.[0].options[0].name).toBe('Coca-Cola 1L');
  });
});

// specs/0079-adicional-materia-prima-some-sem-estoque REQ-4/REQ-6 — mesmo raciocínio de
// `resolveOptionLinkedProduct`, pra opções com `rawMaterialId`.
describe('resolveOptionLinkedRawMaterial (specs/0079-adicional-materia-prima-some-sem-estoque REQ-4)', () => {
  it('opção sem rawMaterialId volta inalterada', () => {
    const option = buildOption({ rawMaterialId: undefined });

    expect(resolveOptionLinkedRawMaterial(option, new Map())).toBe(option);
  });

  it('AC-4: opção com rawMaterialId resolve name e priceDelta da matéria-prima ATUAL, não do snapshot salvo', () => {
    const option = buildOption({ rawMaterialId: 'rm-queijo', name: 'antigo', priceDelta: 1 });
    const rawMaterialsById = new Map([['rm-queijo', { _id: 'rm-queijo', name: 'Catupiry', priceDelta: 8 }]]);

    const resolved = resolveOptionLinkedRawMaterial(option, rawMaterialsById);

    expect(resolved.name).toBe('Catupiry');
    expect(resolved.priceDelta).toBe(8);
  });

  it('specs/0108: opção de matéria-prima sem saldo recebe stockAvailable false', () => {
    const option = buildOption({ rawMaterialId: 'rm-queijo' });
    const rawMaterialsById = new Map([['rm-queijo', { _id: 'rm-queijo', name: 'Catupiry', priceDelta: 8, tracksStock: true, currentStock: 0 }]]);

    expect(resolveOptionLinkedRawMaterial(option, rawMaterialsById).stockAvailable).toBe(false);
  });

  it('AC-6 (REQ-6): matéria-prima apagada mantém o último snapshot conhecido, sem quebrar', () => {
    const option = buildOption({ rawMaterialId: 'rm-apagada', name: 'Catupiry', priceDelta: 8 });

    expect(resolveOptionLinkedRawMaterial(option, new Map())).toBe(option);
  });

  // specs/0100-descricao-item-grupo-adicionais — descrição copiada da matéria-prima, editável no item.
  it('descrição: matéria-prima vinculada resolve a descrição da matéria-prima quando o item não tem a sua', () => {
    const option = buildOption({ rawMaterialId: 'rm-queijo', name: 'antigo' });
    const rawMaterialsById = new Map([['rm-queijo', { _id: 'rm-queijo', name: 'Catupiry', priceDelta: 8, description: 'Cremoso, da casa' }]]);

    expect(resolveOptionLinkedRawMaterial(option, rawMaterialsById).description).toBe('Cremoso, da casa');
  });

  it('descrição: a descrição própria do item vence a da matéria-prima', () => {
    const option = buildOption({ rawMaterialId: 'rm-queijo', description: 'Só 2 colheres' });
    const rawMaterialsById = new Map([['rm-queijo', { _id: 'rm-queijo', name: 'Catupiry', priceDelta: 8, description: 'Cremoso, da casa' }]]);

    expect(resolveOptionLinkedRawMaterial(option, rawMaterialsById).description).toBe('Só 2 colheres');
  });

  it('foto: opção sem foto própria herda a da matéria-prima', () => {
    const option = buildOption({ rawMaterialId: 'rm-queijo', imageUrl: undefined });
    const rawMaterialsById = new Map([['rm-queijo', { _id: 'rm-queijo', name: 'Queijo', priceDelta: 4, imageUrl: 'https://cdn.example.com/queijo.jpg' }]]);

    expect(resolveOptionLinkedRawMaterial(option, rawMaterialsById).imageUrl).toBe('https://cdn.example.com/queijo.jpg');
  });

  it('foto: a foto própria da opção vence a da matéria-prima', () => {
    const option = buildOption({ rawMaterialId: 'rm-queijo', imageUrl: 'https://cdn.example.com/propria.png' });
    const rawMaterialsById = new Map([['rm-queijo', { _id: 'rm-queijo', name: 'Queijo', priceDelta: 4, imageUrl: 'https://cdn.example.com/queijo.jpg' }]]);

    expect(resolveOptionLinkedRawMaterial(option, rawMaterialsById).imageUrl).toBe('https://cdn.example.com/propria.png');
  });

  it('resolve recursivamente dentro de nestedAdditionalGroups (produto composto)', () => {
    const option = buildOption({
      rawMaterialId: undefined,
      nestedAdditionalGroups: [
        {
          id: 'g-nested',
          productId: 'p-1',
          name: 'Recheios',
          type: 'adicionar',
          required: false,
          minSelections: 0,
          maxSelections: 1,
          options: [buildOption({ id: 'o-nested', rawMaterialId: 'rm-queijo', name: 'antigo' })],
        },
      ],
    });
    const rawMaterialsById = new Map([['rm-queijo', { _id: 'rm-queijo', name: 'Catupiry', priceDelta: 8 }]]);

    const resolved = resolveOptionLinkedRawMaterial(option, rawMaterialsById);

    expect(resolved.nestedAdditionalGroups?.[0].options[0]).toMatchObject({ name: 'Catupiry', priceDelta: 8 });
  });
});

// specs/0109-galeria-fotos-produto REQ-12.
describe('syncPrimaryImage (specs/0109-galeria-fotos-produto REQ-12)', () => {
  it('sem `images` no input, devolve inalterado (não mexe em imageUrl)', () => {
    const input = { name: 'Pizza', imageUrl: 'https://antiga.jpg' };

    expect(syncPrimaryImage(input)).toBe(input);
  });

  it('`images` com fotos: imageUrl vira images[0]', () => {
    const input = { images: ['https://nova.jpg', 'https://segunda.jpg'], imageUrl: 'https://antiga.jpg' };

    expect(syncPrimaryImage(input).imageUrl).toBe('https://nova.jpg');
  });

  it('`images` vazio: imageUrl vira undefined (galeria esvaziada)', () => {
    const input = { images: [] as string[], imageUrl: 'https://antiga.jpg' };

    expect(syncPrimaryImage(input).imageUrl).toBeUndefined();
  });
});

describe('ProductMongooseRepository.decrementStock', () => {
  it('reserva somente quando o saldo atual cobre toda a quantidade pedida', async () => {
    const updateOne = jest.spyOn(ProductModel, 'updateOne').mockResolvedValue({ modifiedCount: 0 } as never);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    await expect(repository.decrementStock('product-1', 2)).resolves.toBe(false);
    expect(updateOne).toHaveBeenCalledWith(
      { _id: 'product-1', tracksStock: true, stockQuantity: { $gte: 2 } },
      { $inc: { stockQuantity: -2 } },
    );

    updateOne.mockRestore();
  });
});

// Achado de auditoria (2026-10-31, crítico) — `rawMaterialId`/`linkedProductId`/`templateId` de
// outro restaurante nunca eram validados ao salvar um produto. Mocka `Model.find(...).select(...)
// .lean(...)` devolvendo só os ids que de fato pertencem ao restaurante (simulando o filtro
// `restaurantId` do Mongo) — o que sobra fora dessa lista é o que o método deve reportar como
// estrangeiro.
describe('ProductMongooseRepository.findForeignAdditionalReferences (achado de auditoria 2026-10-31)', () => {
  function mockFind(model: typeof RawMaterialModel | typeof ProductModel | typeof AdditionalGroupTemplateModel, ownedIds: string[]) {
    return jest.spyOn(model, 'find').mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(ownedIds.map((_id) => ({ _id }))),
      }),
    } as never);
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('nenhuma referência estrangeira quando rawMaterialId/linkedProductId/templateId pertencem ao restaurante', async () => {
    mockFind(RawMaterialModel, ['mat-own']);
    mockFind(ProductModel, ['prod-own']);
    mockFind(AdditionalGroupTemplateModel, ['tpl-own']);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    const groups: IProductAdditionalGroupInput[] = [
      {
        id: 'g1', productId: 'p1', name: 'Tamanho', type: 'adicionar', required: true, minSelections: 1, maxSelections: 1,
        options: [
          { id: 'o1', groupId: 'g1', name: 'Com molho', rawMaterialId: 'mat-own' },
          { id: 'o2', groupId: 'g1', name: 'Refri', linkedProductId: 'prod-own' },
        ],
      },
      { id: 'g2', productId: 'p1', templateId: 'tpl-own' },
    ];

    await expect(repository.findForeignAdditionalReferences('r-1', groups)).resolves.toEqual([]);
  });

  it('reporta rawMaterialId, linkedProductId e templateId que pertencem a OUTRO restaurante', async () => {
    mockFind(RawMaterialModel, []); // mat-foreign não pertence a r-1
    mockFind(ProductModel, []); // prod-foreign não pertence a r-1
    mockFind(AdditionalGroupTemplateModel, []); // tpl-foreign não pertence a r-1
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    const groups: IProductAdditionalGroupInput[] = [
      {
        id: 'g1', productId: 'p1', name: 'Tamanho', type: 'adicionar', required: true, minSelections: 1, maxSelections: 1,
        options: [
          { id: 'o1', groupId: 'g1', name: 'Com molho', rawMaterialId: 'mat-foreign' },
          { id: 'o2', groupId: 'g1', name: 'Refri de outro restaurante', linkedProductId: 'prod-foreign' },
        ],
      },
      { id: 'g2', productId: 'p1', templateId: 'tpl-foreign' },
    ];

    const foreign = await repository.findForeignAdditionalReferences('r-1', groups);
    expect(foreign).toEqual(expect.arrayContaining(['mat-foreign', 'prod-foreign', 'tpl-foreign']));
    expect(foreign).toHaveLength(3);
  });

  it('detecta linkedProductId estrangeiro dentro de nestedAdditionalGroups (produto composto)', async () => {
    mockFind(RawMaterialModel, []);
    mockFind(ProductModel, []); // combo-foreign não pertence a r-1
    mockFind(AdditionalGroupTemplateModel, []);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    const groups: IProductAdditionalGroupInput[] = [
      {
        id: 'g1', productId: 'p1', name: 'Combo', type: 'adicionar', required: true, minSelections: 1, maxSelections: 1,
        options: [
          {
            id: 'o1', groupId: 'g1', name: 'Combo completo', priceDelta: 0,
            nestedAdditionalGroups: [
              {
                id: 'g1-1', productId: 'p1', name: 'Bebida', type: 'adicionar', required: true, minSelections: 1, maxSelections: 1,
                options: [{ id: 'o1-1', groupId: 'g1-1', name: 'Refri', linkedProductId: 'combo-foreign' }],
              },
            ],
          },
        ],
      },
    ];

    await expect(repository.findForeignAdditionalReferences('r-1', groups)).resolves.toEqual(['combo-foreign']);
  });
});

// Achado da auditoria pré-produção (31/10/2026) — "listas carregam tudo de uma vez; paginação
// só no front".
describe('ProductMongooseRepository.listByRestaurantPage (achado de auditoria 2026-10-31)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('pagina no servidor (sort/skip/limit) e devolve o total real, não o total da página', async () => {
    const leanMock = jest.fn().mockResolvedValue([{ _id: 'p-2', restaurantId: 'r-1', name: 'Produto 2', price: 10, isAvailable: true, additionalGroups: [] }]);
    const limitMock = jest.fn().mockReturnValue({ lean: leanMock });
    const skipMock = jest.fn().mockReturnValue({ limit: limitMock });
    const sortMock = jest.fn().mockReturnValue({ skip: skipMock });
    jest.spyOn(ProductModel, 'find').mockReturnValue({ sort: sortMock } as never);
    jest.spyOn(ProductModel, 'countDocuments').mockResolvedValue(37);
    const promotionRepository: Partial<IPromotionRepository> = { findActiveByRestaurantId: jest.fn().mockResolvedValue([]) };
    const repository = new ProductMongooseRepository(promotionRepository as IPromotionRepository);

    const result = await repository.listByRestaurantPage('r-1', {}, { skip: 25, limit: 25 });

    expect(ProductModel.find).toHaveBeenCalledWith({ restaurantId: 'r-1' });
    expect(sortMock).toHaveBeenCalledWith({ createdAt: -1 });
    expect(skipMock).toHaveBeenCalledWith(25);
    expect(limitMock).toHaveBeenCalledWith(25);
    expect(result.total).toBe(37);
    expect(result.items.map((p) => p.id)).toEqual(['p-2']);
  });

  it('aplica os mesmos filtros name/isAvailable de listByRestaurant na query paginada', async () => {
    const leanMock = jest.fn().mockResolvedValue([]);
    const limitMock = jest.fn().mockReturnValue({ lean: leanMock });
    const skipMock = jest.fn().mockReturnValue({ limit: limitMock });
    const sortMock = jest.fn().mockReturnValue({ skip: skipMock });
    const findSpy = jest.spyOn(ProductModel, 'find').mockReturnValue({ sort: sortMock } as never);
    jest.spyOn(ProductModel, 'countDocuments').mockResolvedValue(0);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    await repository.listByRestaurantPage('r-1', { name: 'Pizza', isAvailable: true }, { skip: 0, limit: 25 });

    expect(findSpy).toHaveBeenCalledWith({ restaurantId: 'r-1', name: { $regex: 'Pizza', $options: 'i' }, isAvailable: true });
  });

  // specs/0294-filtro-cardapio-lista-produtos.
  it.each([
    ['delivery', { showInDeliveryMenu: { $ne: false } }],
    ['salao', { showInTableMenu: { $ne: false } }],
  ] as const)('specs/0294 AC-1: filtro de cardápio "%s" (produto antigo sem o campo conta como ligado)', async (menu, expected) => {
    const leanMock = jest.fn().mockResolvedValue([]);
    const limitMock = jest.fn().mockReturnValue({ lean: leanMock });
    const skipMock = jest.fn().mockReturnValue({ limit: limitMock });
    const sortMock = jest.fn().mockReturnValue({ skip: skipMock });
    const findSpy = jest.spyOn(ProductModel, 'find').mockReturnValue({ sort: sortMock } as never);
    jest.spyOn(ProductModel, 'countDocuments').mockResolvedValue(0);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    await repository.listByRestaurantPage('r-1', { isAvailable: true, menu }, { skip: 0, limit: 25 });

    expect(findSpy).toHaveBeenCalledWith({ restaurantId: 'r-1', isAvailable: true, ...expected });
  });
});

// specs/0207-dados-fiscais-cadastro REQ-9/AC-5 — produto gravado antes desta spec (sem `unit` no
// documento) é tratado como `'UN'` na leitura, mesmo padrão já usado por `isAlcoholic ?? false`.
describe('ProductMongooseRepository.findManyByIds (specs/0207-dados-fiscais-cadastro)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('produto sem `unit` (gravado antes desta spec) é lido como "UN"', async () => {
    jest.spyOn(ProductModel, 'find').mockReturnValue({
      lean: jest.fn().mockResolvedValue([{ _id: 'p-1', restaurantId: 'r-1', name: 'Produto antigo', price: 10, isAvailable: true }]),
    } as never);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    const [product] = await repository.findManyByIds(['p-1']);

    expect(product.unit).toBe('UN');
  });

  it('produto com `unit` cadastrado mantém o valor salvo', async () => {
    jest.spyOn(ProductModel, 'find').mockReturnValue({
      lean: jest.fn().mockResolvedValue([{ _id: 'p-1', restaurantId: 'r-1', name: 'Produto', price: 10, isAvailable: true, unit: 'KG' }]),
    } as never);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    const [product] = await repository.findManyByIds(['p-1']);

    expect(product.unit).toBe('KG');
  });
});

// specs/0207 T023 (QA B21, 04/12/2026) — NCM apagado no cadastro voltava com o código antigo.
describe('QA B21: NCM, CEST e GTIN apagados', () => {
  afterEach(() => jest.restoreAllMocks());

  it('splitClearedFiscalCodes: vazio (ou só espaços) sai do $set e vai pro $unset; preenchido fica', () => {
    expect(splitClearedFiscalCodes({ name: 'Brigadeiro', ncmCode: '', cestCode: '  ', gtin: '7891234567895' })).toEqual({
      set: { name: 'Brigadeiro', gtin: '7891234567895' },
      unset: { ncmCode: '', cestCode: '' },
    });
  });

  it('update com ncmCode vazio remove o campo do produto ($unset), sem mexer no resto', async () => {
    const findByIdAndUpdate = jest.spyOn(ProductModel, 'findByIdAndUpdate').mockReturnValue({
      lean: () => Promise.resolve({ _id: 'p-1', restaurantId: 'r-1', name: 'Brigadeiro', price: 5, additionalGroups: [] }),
    } as never);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    await repository.update('p-1', { name: 'Brigadeiro', ncmCode: '' });

    const [, update] = findByIdAndUpdate.mock.calls[0] as unknown as [string, { $set: Record<string, unknown>; $unset?: Record<string, unknown> }];
    expect(update.$unset).toEqual({ ncmCode: '' });
    expect(update.$set).not.toHaveProperty('ncmCode');
    expect(update.$set).toMatchObject({ name: 'Brigadeiro' });
  });

  it('update sem campo fiscal vazio não manda $unset', async () => {
    const findByIdAndUpdate = jest.spyOn(ProductModel, 'findByIdAndUpdate').mockReturnValue({
      lean: () => Promise.resolve({ _id: 'p-1', restaurantId: 'r-1', name: 'Brigadeiro', price: 5, additionalGroups: [] }),
    } as never);
    const repository = new ProductMongooseRepository({} as IPromotionRepository);

    await repository.update('p-1', { ncmCode: '21069090' });

    const [, update] = findByIdAndUpdate.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(update).not.toHaveProperty('$unset');
    expect(update).toMatchObject({ $set: { ncmCode: '21069090' } });
  });
});

// specs/0365 REQ-10/AC-6 — promoção "só às terças" vale para o pedido agendado para terça, mesmo lido na segunda.
describe('ProductMongooseRepository.findById com pricingAt (specs/0365)', () => {
  afterEach(() => jest.restoreAllMocks());

  function repositoryWithTuesdayPromotion() {
    jest.spyOn(ProductModel, 'findById').mockReturnValue({
      lean: jest.fn().mockResolvedValue({ _id: 'peixe', restaurantId: 'r-1', name: 'Peixe', price: 30, additionalGroups: [] }),
    } as never);
    const promotion = buildPromotion({ productIds: ['peixe'], discountPercentage: 20, startDate: '2026-01-01T00:00:00.000Z', endDate: undefined, activeDays: ['tuesday'] });
    return new ProductMongooseRepository({ findActiveByRestaurantId: jest.fn().mockResolvedValue([promotion]) } as unknown as IPromotionRepository);
  }

  it('AC-6: lido para terça 12:00 → preço com desconto', async () => {
    const product = await repositoryWithTuesdayPromotion().findById('peixe', { pricingAt: new Date('2026-12-22T15:00:00.000Z') });
    expect(product?.promotionalPrice).toBe(24);
  });

  it('AC-6: lido para quarta → preço cheio', async () => {
    const product = await repositoryWithTuesdayPromotion().findById('peixe', { pricingAt: new Date('2026-12-23T15:00:00.000Z') });
    expect(product?.promotionalPrice).toBeUndefined();
  });
});
