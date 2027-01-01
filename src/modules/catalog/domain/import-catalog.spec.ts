import { IAdditionalGroupTemplate } from '../../additional-group-templates/domain/entities/additional-group-template.entity';
import { IAdditionalGroupTemplateRepository } from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { IMenuCategory } from './entities/menu-category.entity';
import { IProduct } from './entities/product.entity';
import { IMenuCategoryRepository } from './repositories/menu-category.repository.interface';
import { IProductRepository } from './repositories/product.repository.interface';
import { importCatalog, ImportAdditionalRow, ImportProductRow, parseMoney, parseYesNo } from './import-catalog';

// specs/0371 — importação do cardápio por planilha.

const RESTAURANT = 'r1';

function setup(initial: { categories?: Partial<IMenuCategory>[]; products?: Partial<IProduct>[]; templates?: Partial<IAdditionalGroupTemplate>[] } = {}) {
  const categories = (initial.categories ?? []) as IMenuCategory[];
  const products = (initial.products ?? []).map((p) => ({ additionalGroups: [], ...p })) as IProduct[];
  const templates = (initial.templates ?? []).map((t) => ({ type: 'adicionar', options: [], ...t })) as IAdditionalGroupTemplate[];
  let seq = 0;
  const menuCategoryRepository = {
    listByRestaurant: jest.fn(async () => categories.map((c) => ({ ...c, products: [] }))),
    create: jest.fn(async (_r: string, name: string) => {
      const category = { id: `cat-${++seq}`, name } as IMenuCategory;
      categories.push(category);
      return category;
    }),
  } as unknown as jest.Mocked<IMenuCategoryRepository>;
  const productRepository = {
    listByRestaurant: jest.fn(async () => products),
    create: jest.fn(async (_r: string, input: Partial<IProduct>) => ({ id: `prod-${++seq}`, ...input }) as IProduct),
    update: jest.fn(async (id: string, input: Partial<IProduct>) => ({ id, ...input }) as IProduct),
  } as unknown as jest.Mocked<IProductRepository>;
  const additionalGroupTemplateRepository = {
    listByRestaurant: jest.fn(async () => templates),
    create: jest.fn(async (_r: string, input: Partial<IAdditionalGroupTemplate>) => ({ id: `tpl-${++seq}`, ...input }) as IAdditionalGroupTemplate),
    update: jest.fn(async (id: string, input: Partial<IAdditionalGroupTemplate>) => ({ id, ...input }) as IAdditionalGroupTemplate),
  } as unknown as jest.Mocked<IAdditionalGroupTemplateRepository>;
  return { menuCategoryRepository, productRepository, additionalGroupTemplateRepository };
}

const PIZZA: ImportProductRow = { row: 2, category: 'Pizzas', name: 'Calabresa', description: 'Molho, calabresa e cebola', price: '49,90', groups: 'Borda' };
const BURGER: ImportProductRow = { row: 3, category: 'Lanches', name: 'X-Burger', price: 29.9, delivery: 'Sim', salon: 'Não' };
const BORDA: ImportAdditionalRow[] = [
  { row: 2, group: 'Borda', option: 'Catupiry', priceExtra: '8,00', min: 0, max: 1 },
  { row: 3, group: 'Borda', option: 'Cheddar', priceExtra: '8,00' },
];

describe('parseMoney / parseYesNo', () => {
  it('aceita vírgula, ponto, R$ e número da célula', () => {
    expect(parseMoney('29,90')).toBe(29.9);
    expect(parseMoney('29.90')).toBe(29.9);
    expect(parseMoney('R$ 1.299,90')).toBe(1299.9);
    expect(parseMoney(12.5)).toBe(12.5);
    expect(parseMoney('')).toBeUndefined();
    expect(parseMoney('abc')).toBeNaN();
  });

  it('entende Sim/Não e variações', () => {
    expect(parseYesNo('Sim')).toBe(true);
    expect(parseYesNo('nao')).toBe(false);
    expect(parseYesNo('NÃO')).toBe(false);
    expect(parseYesNo(undefined)).toBeUndefined();
    expect(parseYesNo('talvez')).toBeNull();
  });
});

describe('importCatalog', () => {
  it('prévia (dryRun) conta o que será criado e não grava nada', async () => {
    const deps = setup();
    const summary = await importCatalog(RESTAURANT, { products: [PIZZA, BURGER], additionals: BORDA, dryRun: true }, deps);

    expect(summary.errors).toEqual([]);
    expect(summary.categories.created).toEqual(['Pizzas', 'Lanches']);
    expect(summary.products).toEqual({ created: 2, updated: 0 });
    expect(summary.groups.created).toEqual(['Borda']);
    expect(summary.applied).toBe(false);
    expect(deps.menuCategoryRepository.create).not.toHaveBeenCalled();
    expect(deps.productRepository.create).not.toHaveBeenCalled();
    expect(deps.additionalGroupTemplateRepository.create).not.toHaveBeenCalled();
  });

  // AC-3 / AC-6
  it('com erro em alguma linha, mostra aba e linha e não grava nada', async () => {
    const deps = setup();
    const summary = await importCatalog(RESTAURANT, {
      products: [PIZZA, { row: 5, category: 'Lanches', name: 'X-Salada', price: '' }, { row: 6, category: 'Lanches', name: 'X-Egg', price: '20', groups: 'Molhos' }],
      additionals: BORDA,
      dryRun: false,
    }, deps);

    expect(summary.errors).toEqual([
      { sheet: 'Produtos', row: 5, message: 'preço obrigatório' },
      { sheet: 'Produtos', row: 6, message: 'grupo de adicionais "Molhos" não existe na aba Adicionais' },
    ]);
    expect(summary.applied).toBe(false);
    expect(deps.productRepository.create).not.toHaveBeenCalled();
    expect(deps.additionalGroupTemplateRepository.create).not.toHaveBeenCalled();
  });

  it('valida o grupo: máximo maior que as opções e opção repetida', async () => {
    const deps = setup();
    const summary = await importCatalog(RESTAURANT, {
      products: [PIZZA],
      additionals: [
        { row: 2, group: 'Borda', option: 'Catupiry', priceExtra: '8', min: 1, max: 3 },
        { row: 3, group: 'borda', option: 'catupiry', priceExtra: '8' },
      ],
      dryRun: true,
    }, deps);

    expect(summary.errors.map((e) => `${e.sheet} ${e.row}: ${e.message}`)).toEqual([
      'Adicionais 2: grupo "Borda": o máximo (3) não pode ser maior que a quantidade de opções (1)',
      'Adicionais 3: opção "catupiry" repetida no grupo "Borda"',
    ]);
  });

  it('cria grupo reutilizável, categorias e produtos com os padrões do cadastro, ligando o grupo à pizza', async () => {
    const deps = setup();
    const summary = await importCatalog(RESTAURANT, { products: [PIZZA, BURGER], additionals: BORDA, dryRun: false }, deps);

    expect(summary.applied).toBe(true);
    expect(deps.additionalGroupTemplateRepository.create).toHaveBeenCalledWith(RESTAURANT, expect.objectContaining({
      name: 'Borda', type: 'adicionar', required: false, minSelections: 0, maxSelections: 1,
      options: [{ name: 'Catupiry', priceDelta: 8 }, { name: 'Cheddar', priceDelta: 8 }],
    }));
    const templateId = (await deps.additionalGroupTemplateRepository.create.mock.results[0].value).id;
    expect(deps.menuCategoryRepository.create.mock.calls.map((call) => call[1])).toEqual(['Pizzas', 'Lanches']);
    const [pizzaCall, burgerCall] = deps.productRepository.create.mock.calls.map((call) => call[1]);
    expect(pizzaCall).toEqual(expect.objectContaining({
      name: 'Calabresa', description: 'Molho, calabresa e cebola', price: 49.9, isAvailable: true, showInDeliveryMenu: true, showInTableMenu: true,
      additionalGroups: [expect.objectContaining({ productId: 'new', templateId })],
    }));
    expect(burgerCall).toEqual(expect.objectContaining({ name: 'X-Burger', price: 29.9, showInDeliveryMenu: true, showInTableMenu: false, additionalGroups: [] }));
  });

  // AC-4 / REQ-8
  it('produto com o mesmo nome na mesma categoria é atualizado (não duplica) e só os campos preenchidos mudam', async () => {
    const deps = setup({
      categories: [{ id: 'c-lanches', name: 'Lanches' }],
      products: [{ id: 'p-burger', menuCategoryId: 'c-lanches', name: 'X-Burger', description: 'Antiga', price: 25 }],
    });
    const summary = await importCatalog(RESTAURANT, {
      products: [{ row: 2, category: '  lanches ', name: 'x-burger', price: '31,50' }],
      additionals: [],
      dryRun: false,
    }, deps);

    expect(summary.products).toEqual({ created: 0, updated: 1 });
    expect(summary.categories).toEqual({ created: [], existing: 1 });
    expect(deps.menuCategoryRepository.create).not.toHaveBeenCalled();
    expect(deps.productRepository.create).not.toHaveBeenCalled();
    expect(deps.productRepository.update).toHaveBeenCalledWith('p-burger', { price: 31.5 });
  });

  // AC-5 / REQ-7 / REQ-8
  it('grupo existente com o mesmo nome é atualizado sem perder opções; produto existente ganha a referência sem perder grupos', async () => {
    const deps = setup({
      categories: [{ id: 'c-pizzas', name: 'Pizzas' }],
      products: [{
        id: 'p-calabresa', menuCategoryId: 'c-pizzas', name: 'Calabresa', price: 45,
        additionalGroups: [{ id: 'g-inline', productId: 'p-calabresa', name: 'Bebida', type: 'adicionar', required: false, minSelections: 0, maxSelections: 1,
          options: [{ id: 'o1', groupId: 'g-inline', name: 'Coca', priceDelta: 6, stockAvailable: true }] }],
      }],
      templates: [{ id: 'tpl-borda', name: 'BORDA', options: [{ id: 'x1', templateId: 'tpl-borda', name: 'Chocolate', priceDelta: 10 }, { id: 'x2', templateId: 'tpl-borda', name: 'Catupiry', priceDelta: 5 }] }],
    });
    const summary = await importCatalog(RESTAURANT, { products: [PIZZA], additionals: BORDA, dryRun: false }, deps);

    expect(summary.groups).toEqual({ created: [], updated: ['BORDA'] });
    expect(deps.additionalGroupTemplateRepository.update).toHaveBeenCalledWith('tpl-borda', expect.objectContaining({
      name: 'BORDA',
      options: [{ name: 'Chocolate', priceDelta: 10 }, { name: 'Catupiry', priceDelta: 8 }, { name: 'Cheddar', priceDelta: 8 }],
    }));
    const update = deps.productRepository.update.mock.calls[0][1];
    expect(update.additionalGroups).toEqual([
      expect.objectContaining({ id: 'g-inline', options: [{ id: 'o1', groupId: 'g-inline', name: 'Coca', priceDelta: 6 }] }),
      expect.objectContaining({ productId: 'p-calabresa', templateId: 'tpl-borda' }),
    ]);
  });

  it('produto que cita um grupo já cadastrado (fora da planilha) usa esse grupo', async () => {
    const deps = setup({ templates: [{ id: 'tpl-molhos', name: 'Molhos', options: [{ id: 'm1', templateId: 'tpl-molhos', name: 'Barbecue', priceDelta: 2 }] }] });
    const summary = await importCatalog(RESTAURANT, { products: [{ row: 2, category: 'Lanches', name: 'X-Egg', price: 22, groups: 'molhos' }], additionals: [], dryRun: false }, deps);

    expect(summary.errors).toEqual([]);
    expect(deps.productRepository.create.mock.calls[0][1].additionalGroups).toEqual([expect.objectContaining({ templateId: 'tpl-molhos' })]);
  });

  it('planilha sem produtos e produto repetido viram erro', async () => {
    const empty = await importCatalog(RESTAURANT, { products: [{ row: 2 }], additionals: [], dryRun: true }, setup());
    expect(empty.errors).toEqual([{ sheet: 'Produtos', row: 2, message: 'nenhum produto encontrado na aba Produtos' }]);

    const repeated = await importCatalog(RESTAURANT, { products: [BURGER, { ...BURGER, row: 9 }], additionals: [], dryRun: true }, setup());
    expect(repeated.errors).toEqual([{ sheet: 'Produtos', row: 9, message: 'produto "X-Burger" repetido na categoria "Lanches" (já está na linha 3)' }]);
  });
});
