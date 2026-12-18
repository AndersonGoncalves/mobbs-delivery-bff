import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IAdditionalGroupTemplateRepository } from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { BUSINESS_TYPES } from './business-type';
import { DEFAULT_CATALOGS_BY_BUSINESS_TYPE } from './default-catalogs-by-business-type';
import { seedDefaultCatalog } from './seed-default-catalog';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { DEFAULT_RAW_MATERIALS } from './default-raw-materials';

function allProducts(businessType: (typeof BUSINESS_TYPES)[number]) {
  return DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType].categories.flatMap((category) => category.products);
}

function buildDeps() {
  const menuCategoryRepository = {
    create: jest.fn().mockImplementation(async (_restaurantId: string, name: string) => ({ id: `c-${name}`, name })),
  } as unknown as IMenuCategoryRepository;
  const productRepository = {
    create: jest.fn().mockImplementation(async (_restaurantId: string, input: Record<string, unknown>) => ({ id: `p-${input.name}`, ...input })),
    update: jest.fn().mockResolvedValue({}),
  } as unknown as IProductRepository;
  const additionalGroupTemplateRepository = {
    create: jest
      .fn()
      .mockImplementation(async (_restaurantId: string, input: Record<string, unknown>) => ({ id: `agt-${input.name}`, ...input })),
    // specs/0049-catalogo-padrao-bebidas-reais REQ-18 — 3ª passada de seedDefaultCatalog.
    update: jest.fn().mockResolvedValue({}),
  } as unknown as IAdditionalGroupTemplateRepository;
  const rawMaterialRepository = {
    create: jest.fn().mockImplementation(async (_restaurantId: string, name: string, priceDelta: number, unit: string) => ({
      id: `rm-${name}`,
      name,
      priceDelta,
      unit,
    })),
  } as unknown as IRawMaterialRepository;
  return { menuCategoryRepository, productRepository, additionalGroupTemplateRepository, rawMaterialRepository };
}

describe('seedDefaultCatalog', () => {
  it('cria todas as categorias, todos os produtos e todos os grupos de adicionais do tipo de negócio', async () => {
    const deps = buildDeps();
    const catalog = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.pizzaria;

    await seedDefaultCatalog('r-1', 'pizzaria', deps);

    for (const category of catalog.categories) {
      expect(deps.menuCategoryRepository.create).toHaveBeenCalledWith('r-1', category.categoryName);
    }
    expect(deps.productRepository.create).toHaveBeenCalledTimes(allProducts('pizzaria').length);
    for (const product of allProducts('pizzaria')) {
      expect(deps.productRepository.create).toHaveBeenCalledWith(
        'r-1',
        expect.objectContaining({ name: product.name, price: product.price, isAvailable: true, additionalGroups: [] }),
      );
    }
    expect(deps.additionalGroupTemplateRepository.create).toHaveBeenCalledTimes(catalog.additionalGroupTemplates.length);
  });

  it.each(BUSINESS_TYPES)('tipo "%s" tem um catálogo definido, com ao menos 1 produto', async (businessType) => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', businessType, deps);

    expect(allProducts(businessType).length).toBeGreaterThan(0);
    expect(deps.productRepository.create).toHaveBeenCalledTimes(allProducts(businessType).length);
  });

  // specs/0049-catalogo-padrao-bebidas-reais REQ-17 — corrige a asserção original (REQ-9,
  // "nenhum produto tem imageUrl nesta v1"): os 12 produtos de bebida (todos com foto real
  // publicada) têm imageUrl, em todos os tipos de negócio — outras categorias podem ou não ter
  // (ex.: as pizzas de "pizzaria" também ganharam foto, fora do escopo desta spec).
  it('os 12 produtos de "Bebidas" têm imageUrl, em todos os tipos de negócio', () => {
    for (const businessType of BUSINESS_TYPES) {
      const bebidas = DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType].categories.find((category) => category.categoryName === 'Bebidas');
      for (const product of bebidas!.products) {
        expect(product.imageUrl).toContain('app-imagens/');
      }
    }
  });

  it('specs/0257 AC-1: as 6 marmitas da Marmitaria têm foto própria em app-imagens/', () => {
    const marmitas = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.marmitaria.categories.find((category) => category.categoryName === 'Marmitas')!.products;

    expect(marmitas.map((product) => [product.name, product.imageUrl?.split('app-imagens/')[1]])).toEqual([
      ['Marmita Frango Grelhado', 'marmita-frango-grelhado.webp'],
      ['Marmita Carne de Panela', 'marmita-carne-de-panela.webp'],
      ['Marmita Filé de Peixe', 'marmita-file-de-peixe.webp'],
      ['Marmita Fitness', 'marmita-fitness.webp'],
      ['Marmita Vegetariana', 'marmita-vegetariana.webp'],
      ['Marmita Sobrecoxa de Frango', 'marmita-sobrecoxa-frango.webp'],
    ]);
  });

  it('specs/0265 AC-1: açaís e sorvetes do Açaí/Sorveteria têm foto própria em app-imagens/', () => {
    // specs/0332 — mesmas fotos, agora divididas entre os ramos Açaí e Sorveteria.
    const photos = [...DEFAULT_CATALOGS_BY_BUSINESS_TYPE.acai.categories, ...DEFAULT_CATALOGS_BY_BUSINESS_TYPE.sorveteria.categories]
      .filter((category) => ['Açaí', 'Sorvetes'].includes(category.categoryName))
      .flatMap((category) => category.products.map((product) => [product.name, product.imageUrl?.split('app-imagens/')[1]]));

    expect(photos).toEqual([
      ['Açaí 300ml', 'acai-300ml.webp'],
      ['Açaí 500ml', 'acai-500ml.webp'],
      ['Açaí 700ml', 'acai-700ml.webp'],
      ['Sorvete 1 bola', 'sorvete-1-bola.webp'],
      ['Sorvete 2 bolas', 'sorvete-2-bolas.webp'],
      ['Casquinha', 'casquinha.webp'],
      ['Sundae', 'sundae.webp'],
      ['Milkshake 300 ml', 'milkshake-300ml.webp'],
    ]);
  });

  it('specs/0266 AC-1: combinados, temaki e yakisoba da Comida japonesa têm foto própria (Hot Roll desde specs/0325 REQ-8)', () => {
    const combinados = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.comida_japonesa.categories.find((category) => category.categoryName === 'Combinados')!.products;

    expect(combinados.map((product) => [product.name, product.imageUrl?.split('app-imagens/')[1]])).toEqual([
      ['Combinado 10 peças', 'combinado-10-pecas.webp'],
      ['Combinado 20 peças', 'combinado-20-pecas.webp'],
      ['Temaki Salmão', 'temaki-salmao.webp'],
      ['Yakisoba', 'yakisoba.webp'],
      ['Hot Roll', 'hot-roll.webp'],
    ]);
  });

  it('specs/0257 AC-2: "Marmita Vegetariana" sem ovo e "Marmita Sobrecoxa de Frango" a R$ 20,00', () => {
    const marmitas = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.marmitaria.categories[0].products;
    const vegetariana = marmitas.find((product) => product.name === 'Marmita Vegetariana')!;
    const sobrecoxa = marmitas.find((product) => product.name === 'Marmita Sobrecoxa de Frango')!;

    expect(vegetariana.description).not.toMatch(/ovo/i);
    expect(sobrecoxa).toEqual(expect.objectContaining({ description: 'Arroz, feijão, macarrão e 2 sobrecoxas de frango.', price: 20 }));
  });

  // specs/0325-catalogo-padrao-por-ramo REQ-1/REQ-2/REQ-3 — substitui o antigo AC-11 "[própria, Lanches, Bebidas,
  // Sobremesas] em todo ramo": os salgados comuns (Lanches) só entram em pastelaria, lanches em geral e restaurante;
  // o açaí não traz sobremesas. Lista de categorias já juntando as de mesmo nome, como o seed faz.
  const mergedCategoryNames = (businessType: (typeof BUSINESS_TYPES)[number]) => [
    ...new Set(DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType].categories.map((category) => category.categoryName)),
  ];

  it.each([
    ['pizzaria', ['Pizzas', 'Lanches', 'Bebidas', 'Sobremesas']],
    ['hamburgueria', ['Hambúrgueres', 'Porções', 'Bebidas', 'Sobremesas']],
    ['pastelaria', ['Pastéis', 'Lanches', 'Bebidas', 'Sobremesas']],
    ['comida_japonesa', ['Combinados', 'Bebidas', 'Sobremesas']],
    // specs/0332 — Açaí e Sorveteria separados.
    ['acai', ['Açaí', 'Bebidas']],
    ['sorveteria', ['Sorvetes', 'Bebidas']],
    ['lanches_gerais', ['Lanches', 'Bebidas', 'Sobremesas']],
    ['marmitaria', ['Marmitas', 'Bebidas', 'Sobremesas']],
    ['restaurante', ['Pratos executivos', 'Porções', 'Lanches', 'Bebidas', 'Sobremesas']],
    // specs/0334 — ramos novos, só com as categorias + Bebidas.
    ['doceria', ['Doces', 'Bolos e tortas', 'Docinhos', 'Bebidas']],
    ['emporio', ['Mercearia', 'Frios e laticínios', 'Grãos e cereais', 'Bebidas']],
    ['espetaria', ['Espetinhos', 'Porções', 'Acompanhamentos', 'Bebidas']],
    ['padaria', ['Pães', 'Salgados', 'Doces e bolos', 'Bebidas']],
    ['produtos_naturais', ['Lanches naturais', 'Saladas', 'Sucos e vitaminas', 'Bebidas']],
  ] as const)('specs/0325 AC-1: tipo "%s" nasce com as categorias %j', (businessType, expected) => {
    expect(mergedCategoryNames(businessType)).toEqual(expected);
  });

  it('specs/0325 AC-1: salgados comuns só em pizzaria, pastelaria, lanches em geral e restaurante', () => {
    for (const businessType of BUSINESS_TYPES) {
      const names = allProducts(businessType).map((product) => product.name);
      const expected = ['pizzaria', 'pastelaria', 'lanches_gerais', 'restaurante'].includes(businessType);
      expect([businessType, names.includes('Coxinha de frango')]).toEqual([businessType, expected]);
    }
  });

  it.each(['acai', 'sorveteria'] as const)('specs/0325 AC-2 / 0332: "%s" sem sobremesas comuns (nem salgados)', (businessType) => {
    const names = allProducts(businessType).map((product) => product.name);
    expect(names).not.toContain('Pudim de leite');
    expect(names).not.toContain('Coxinha de frango');
  });

  // specs/0332 AC-1 — cada ramo só com os seus produtos.
  it('specs/0332 AC-1: Açaí sem sorvetes e Sorveteria sem açaí nem os grupos do copo', () => {
    expect(allProducts('acai').map((product) => product.name)).not.toContain('Sundae');
    expect(allProducts('sorveteria').map((product) => product.name)).not.toContain('Açaí 500ml');
    expect(DEFAULT_CATALOGS_BY_BUSINESS_TYPE.sorveteria.additionalGroupTemplates.map((item) => item.name)).not.toContain('Acompanhamentos');
  });

  // specs/0334 AC-2 — ramos novos sem produtos de exemplo: só as bebidas reais (com foto) e os grupos de bebidas.
  it.each(['doceria', 'emporio', 'espetaria', 'padaria', 'produtos_naturais'] as const)(
    'specs/0334 AC-2: "%s" nasce com as categorias do ramo vazias e só os produtos de Bebidas',
    (businessType) => {
      const catalog = DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType];
      const nonDrinks = catalog.categories.filter((category) => category.categoryName !== 'Bebidas');
      expect(nonDrinks.every((category) => category.products.length === 0)).toBe(true);
      expect(allProducts(businessType).every((product) => Boolean(product.imageUrl))).toBe(true);
      expect(catalog.additionalGroupTemplates.map((template) => template.name)).toEqual(['Refri?', 'Bebidas?']);
    },
  );

  it('specs/0325 AC-3: lanches em geral sem "Coxinha" repetida e com o Suco Natural no fim de Bebidas', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'lanches_gerais', deps);

    const categoryNames = (deps.menuCategoryRepository.create as jest.Mock).mock.calls.map((call) => call[1]);
    expect(categoryNames).toEqual(['Lanches', 'Bebidas', 'Sobremesas']);
    const created = (deps.productRepository.create as jest.Mock).mock.calls.map((call) => ({ name: call[1].name, menuCategoryId: call[1].menuCategoryId }));
    expect(created.filter((product) => product.name === 'Coxinha')).toHaveLength(0);
    expect(created.filter((product) => product.name === 'Coxinha de frango')).toHaveLength(1);
    // specs/0325 AC-7
    expect(created.filter((product) => product.name === 'Salgado Assado')).toHaveLength(0);
    const bebidas = created.filter((product) => product.menuCategoryId === 'c-Bebidas').map((product) => product.name);
    expect(bebidas).toHaveLength(13);
    expect(bebidas[12]).toBe('Suco Natural');
  });

  it('specs/0325 AC-8: os 11 produtos que estavam sem foto têm a sua em app-imagens/, e nenhum produto do padrão fica sem foto', () => {
    const expected: Record<string, string> = {
      'Batata frita': 'batata-frita.webp',
      'Bife acebolado': 'bife-acebolado.webp',
      'Parmegiana de frango': 'parmegiana-de-frango.webp',
      'Strogonoff de frango': 'strogonoff-de-frango.webp',
      'Calabresa acebolada': 'calabresa-acebolada.webp',
      'Frango a passarinho': 'frango-a-passarinho.webp',
      'Mandioca frita': 'mandioca-frita.webp',
      'Hot Roll': 'hot-roll.webp',
      'Misto Quente': 'misto-quente.webp',
      Bauru: 'bauru.webp',
      'Suco Natural': 'suco-natural.webp',
    };
    const products = Object.values(DEFAULT_CATALOGS_BY_BUSINESS_TYPE).flatMap((catalog) => catalog.categories.flatMap((category) => category.products));

    expect(products.filter((product) => !product.imageUrl).map((product) => product.name)).toEqual([]);
    for (const [name, file] of Object.entries(expected)) {
      const found = products.filter((product) => product.name === name);
      expect(found.length).toBeGreaterThan(0);
      found.forEach((product) => expect(product.imageUrl).toContain(`app-imagens/${file}`));
    }
  });

  it('specs/0325 AC-4: molhos da comida japonesa são Shoyu, Tarê, Wasabi e Gengibre', () => {
    const molhos = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.comida_japonesa.additionalGroupTemplates.find((template) => template.name === 'Molhos')!;
    expect(molhos.options.map((option) => option.name)).toEqual(['Shoyu', 'Tarê', 'Wasabi', 'Gengibre']);
  });

  it('specs/0325 AC-5: hamburgueria traz a porção de Batata frita', () => {
    const porcoes = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.hamburgueria.categories.find((category) => category.categoryName === 'Porções')!;
    expect(porcoes.products).toEqual([expect.objectContaining({ name: 'Batata frita', price: 18 })]);
  });

  // specs/0049-catalogo-padrao-bebidas-reais REQ-17.
  it('AC-17: "Bebidas" tem os 12 produtos reais, todos availableAsAdditional, pra todos os tipos de negócio', () => {
    for (const businessType of BUSINESS_TYPES) {
      const bebidas = DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType].categories.find((category) => category.categoryName === 'Bebidas');

      expect(bebidas?.products).toHaveLength(12);
      for (const product of bebidas!.products) {
        expect(product.availableAsAdditional).toBe(true);
      }
    }
  });

  // specs/0049-catalogo-padrao-bebidas-reais REQ-18/REQ-19.
  it('AC-18/AC-19: template "Refri?" tem as 5 opções vinculadas aos produtos reais, com os preços validados em produção', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'pizzaria', deps);

    expect(deps.additionalGroupTemplateRepository.update).toHaveBeenCalledWith(
      'agt-Refri?',
      expect.objectContaining({
        options: [
          expect.objectContaining({ name: 'Coca-Cola 1 litro', priceDelta: 10, linkedProductId: 'p-Coca-Cola 1 litro', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Guaraná Antarctica 1 litro', priceDelta: 8, linkedProductId: 'p-Guaraná Antarctica 1 litro', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Fanta Laranja 1 litro', priceDelta: 8, linkedProductId: 'p-Fanta Laranja 1 litro', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Fanta Uva 1 litro', priceDelta: 8, linkedProductId: 'p-Fanta Uva 1 litro', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Sprite 1 litro', priceDelta: 8, linkedProductId: 'p-Sprite 1 litro', imageUrl: expect.stringContaining('app-imagens/') }),
        ],
      }),
    );
  });

  it('AC-18/AC-19: template "Bebidas?" tem as 7 opções vinculadas, "Água indaiá com gás" no preço novo (R$3,50)', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'pizzaria', deps);

    expect(deps.additionalGroupTemplateRepository.update).toHaveBeenCalledWith(
      'agt-Bebidas?',
      expect.objectContaining({
        options: [
          expect.objectContaining({ name: 'Coca-Cola lata 350ml', linkedProductId: 'p-Coca-Cola lata 350ml', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Guaraná Antarctica lata 350ml', linkedProductId: 'p-Guaraná Antarctica lata 350ml', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Fanta Laranja lata 350ml', linkedProductId: 'p-Fanta Laranja lata 350ml', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Fanta Uva lata 350ml', linkedProductId: 'p-Fanta Uva lata 350ml', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Sprite lata 350ml', linkedProductId: 'p-Sprite lata 350ml', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Água indaiá com gás 500ml', priceDelta: 3.5, linkedProductId: 'p-Água indaiá com gás 500ml', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Água indaiá sem gás 500ml', linkedProductId: 'p-Água indaiá sem gás 500ml', imageUrl: expect.stringContaining('app-imagens/') }),
        ],
      }),
    );
  });

  it('templates sem opção vinculada (ex.: "Sabores da Pizza") não chamam additionalGroupTemplateRepository.update', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'pizzaria', deps);

    expect(deps.additionalGroupTemplateRepository.update).not.toHaveBeenCalledWith('agt-Sabores da Pizza', expect.anything());
    expect(deps.additionalGroupTemplateRepository.update).not.toHaveBeenCalledWith('agt-Tamanho', expect.anything());
  });

  // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-12; specs/0049-catalogo-padrao-bebidas-reais REQ-20.
  // Ordem ajustada manualmente pelo usuário (fora desta spec) — "Bordas" primeiro.
  it('AC-12/AC-20: pizzaria ganha "Pizza grande 2 sabores + Refri 1L grátis" vinculado a Bordas + Sabores da Pizza + Refri?', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'pizzaria', deps);

    expect(deps.productRepository.update).toHaveBeenCalledWith(
      'p-Pizza grande 2 sabores + Refri 1L grátis',
      expect.objectContaining({
        additionalGroups: [
          expect.objectContaining({ productId: 'p-Pizza grande 2 sabores + Refri 1L grátis', templateId: 'agt-Bordas' }),
          expect.objectContaining({ productId: 'p-Pizza grande 2 sabores + Refri 1L grátis', templateId: 'agt-Sabores da Pizza' }),
          expect.objectContaining({ productId: 'p-Pizza grande 2 sabores + Refri 1L grátis', templateId: 'agt-Refri?' }),
        ],
      }),
    );
  });

  it('AC-12: o template "Sabores da Pizza" tem min 2, max 2 e as 5 opções pedidas', () => {
    const template = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.pizzaria.additionalGroupTemplates.find((t) => t.name === 'Sabores da Pizza');

    expect(template?.required).toBe(true);
    expect(template?.minSelections).toBe(2);
    expect(template?.maxSelections).toBe(2);
    expect(template?.options.map((option) => option.name)).toEqual(['Mussarela', 'Mista', 'Calabresa', 'Frango', 'Carne do Sol']);
  });

  // Regressão — "Sabores da Pizza" não tem `linkedProductName` nas opções (são texto puro, não
  // vinculadas a um produto), então a 3ª passada do seed (que só resolve `linkedProductId`) nunca
  // toca nesse template — o `imageUrl` precisa chegar já na criação (1ª passada), senão a opção
  // nasce sem foto mesmo com `imageUrl` preenchido no catálogo.
  it('AC-12: o template "Sabores da Pizza" é criado com o imageUrl de cada opção', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'pizzaria', deps);

    expect(deps.additionalGroupTemplateRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({
        name: 'Sabores da Pizza',
        options: [
          expect.objectContaining({ name: 'Mussarela', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Mista', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Calabresa', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Frango', imageUrl: expect.stringContaining('app-imagens/') }),
          expect.objectContaining({ name: 'Carne do Sol', imageUrl: expect.stringContaining('app-imagens/') }),
        ],
      }),
    );
  });

  it('produtos sem linkedAdditionalGroupTemplateNames não chamam productRepository.update', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'hamburgueria', deps);

    expect(deps.productRepository.update).not.toHaveBeenCalled();
  });

  it('AC-21: todo ramo ganha as matérias-primas padrão (queijo, ovos, etc.) no cadastro', async () => {
    for (const businessType of BUSINESS_TYPES) {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', businessType, deps);

      const created = (deps.rawMaterialRepository.create as jest.Mock).mock.calls.map((call) => call[1]);
      expect(created).toEqual(DEFAULT_RAW_MATERIALS.map((material) => material.name));
      expect(created).toEqual(expect.arrayContaining(['Queijo mussarela', 'Ovo']));
    }
  });

  // specs/0325 REQ-6 — "Restaurante" reformulado (16/12/2026): pratos executivos, porções, salgados, bebidas e
  // sobremesas (antes era a soma de pizzaria + hamburgueria + pastelaria + lanches, pedido de 27/11/2026).
  describe('specs/0325 AC-6: tipo "restaurante"', () => {
    const catalog = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.restaurante;
    const productsOf = (categoryName: string) =>
      catalog.categories.filter((category) => category.categoryName === categoryName).flatMap((category) => category.products.map((product) => product.name));

    it('cria cada categoria uma vez só, na ordem [Pratos executivos, Porções, Lanches, Bebidas, Sobremesas]', async () => {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', 'restaurante', deps);

      const categoryNames = (deps.menuCategoryRepository.create as jest.Mock).mock.calls.map((call) => call[1]);
      expect(categoryNames).toEqual(['Pratos executivos', 'Porções', 'Lanches', 'Bebidas', 'Sobremesas']);
    });

    it('traz os pratos executivos e as porções sugeridos, sem pizza, hambúrguer ou pastel', () => {
      expect(productsOf('Pratos executivos')).toEqual(['Frango grelhado', 'Bife acebolado', 'Filé de peixe', 'Parmegiana de frango', 'Strogonoff de frango']);
      expect(productsOf('Porções')).toEqual(['Batata frita', 'Calabresa acebolada', 'Frango a passarinho', 'Mandioca frita']);
      expect(productsOf('Bebidas')).toContain('Suco Natural');
      const all = allProducts('restaurante').map((name) => name.name);
      expect(all.some((name) => /^Pizza|^X-|^Pastel/.test(name))).toBe(false);
      expect(new Set(all).size).toBe(all.length);
    });

    // specs/0325 REQ-9 — foto própria (prato servido), não mais a foto da marmita.
    it('frango grelhado e filé de peixe têm foto própria de prato, não a da marmita', () => {
      const products = catalog.categories.flatMap((category) => category.products);
      expect(products.find((product) => product.name === 'Frango grelhado')?.imageUrl).toContain('app-imagens/frango-grelhado.webp');
      expect(products.find((product) => product.name === 'Filé de peixe')?.imageUrl).toContain('app-imagens/file-de-peixe.webp');
    });

    it('grupos "Acompanhamentos extra", "Ponto da carne" e os de bebida, sem nome repetido', () => {
      const names = catalog.additionalGroupTemplates.map((template) => template.name);
      expect(names).toEqual(['Acompanhamentos extra', 'Ponto da carne', 'Refri?', 'Bebidas?']);
    });

    it('"Bife acebolado" nasce ligado ao "Ponto da carne"', async () => {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', 'restaurante', deps);

      expect(deps.productRepository.update).toHaveBeenCalledWith(
        'p-Bife acebolado',
        expect.objectContaining({ additionalGroups: [expect.objectContaining({ templateId: 'agt-Ponto da carne' })] }),
      );
    });
  });

  // specs/0039 T026 (pedido do usuário, 30/11/2026) — todo pastel do modelo tem descrição.
  it('pastelaria: todos os pastéis do modelo têm descrição', () => {
    const pasteis = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.pastelaria.categories.find((category) => category.categoryName === 'Pastéis')!;
    expect(pasteis.products.length).toBeGreaterThan(0);
    for (const product of pasteis.products) {
      expect(product.description?.trim()).toBeTruthy();
    }
  });

  // specs/0249 S40 — loja nova grava a foto original de cada produto (para "Restaurar imagem original").
  it('specs/0249 S40: cada produto nasce com defaultImageUrl igual à foto do cardápio padrão', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'pizzaria', deps);

    const calls = (deps.productRepository.create as jest.Mock).mock.calls.map((call) => call[1]);
    expect(calls.find((input) => input.name === 'Pizza Mussarela')).toEqual(
      expect.objectContaining({ imageUrl: expect.stringContaining('pizza-mussarela.jpeg'), defaultImageUrl: expect.stringContaining('pizza-mussarela.jpeg') }),
    );
    for (const input of calls) expect(input.defaultImageUrl).toBe(input.imageUrl);
  });

  // specs/0249 S19 + specs/0248 D11 — cardápio padrão de Açaí/Sorveteria (só lojas novas).
  // specs/0332 — agora dois ramos: o copo de açaí no Açaí, os sorvetes na Sorveteria.
  describe('specs/0249 S19 / 0248 D11 / 0332: Açaí e Sorveteria', () => {
    const catalog = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.acai;
    const template = (name: string) => catalog.additionalGroupTemplates.find((item) => item.name === name)!;

    // specs/0325 REQ-2 — sem "Sobremesas" também.
    it('Açaí: categorias [Açaí, Bebidas], sem "Lanches" (coxinha etc.)', () => {
      expect(catalog.categories.map((category) => category.categoryName)).toEqual(['Açaí', 'Bebidas']);
      const names = catalog.categories.flatMap((category) => category.products.map((product) => product.name));
      expect(names).not.toContain('Coxinha de frango');
    });

    it('Sorveteria: "Sorvetes" traz sorvetes com preço', () => {
      const sorvetes = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.sorveteria.categories.find((category) => category.categoryName === 'Sorvetes')!.products;
      expect(sorvetes.map((product) => product.name)).toEqual(
        expect.arrayContaining(['Sorvete 1 bola', 'Sorvete 2 bolas', 'Casquinha', 'Milkshake 300 ml']),
      );
      for (const product of sorvetes) expect(product.price).toBeGreaterThan(0);
    });

    it('"Fruta (escolha uma)" obrigatório 1..1 e "Acompanhamentos" opcional 0..8 (não vira seletor de quantidade)', () => {
      expect(template('Fruta (escolha uma)')).toEqual(expect.objectContaining({ required: true, minSelections: 1, maxSelections: 1 }));
      expect(template('Fruta (escolha uma)').options.map((option) => option.name)).toEqual(['Banana', 'Morango', 'Kiwi']);
      const acompanhamentos = template('Acompanhamentos');
      expect(acompanhamentos).toEqual(expect.objectContaining({ required: false, minSelections: 0, maxSelections: 8 }));
      expect(acompanhamentos.options).toHaveLength(8);
      expect(acompanhamentos.options.every((option) => option.priceDelta === 0)).toBe(true);
      expect(acompanhamentos.minSelections === acompanhamentos.maxSelections && acompanhamentos.maxSelections > 1).toBe(false);
    });

    it('os 3 copos de açaí (um por tamanho, sem grupo de tamanho) nascem ligados aos dois grupos por templateId', async () => {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', 'acai', deps);

      expect(catalog.additionalGroupTemplates.map((item) => item.name)).not.toContain('Tamanho do copo');
      const updates = (deps.productRepository.update as jest.Mock).mock.calls;
      for (const cup of ['Açaí 300ml', 'Açaí 500ml', 'Açaí 700ml']) {
        const call = updates.find(([id]) => id === `p-${cup}`);
        expect(call?.[1].additionalGroups.map((group: { templateId: string }) => group.templateId)).toEqual([
          'agt-Fruta (escolha uma)',
          'agt-Acompanhamentos',
        ]);
      }
      expect(updates).toHaveLength(3);
    });
  });
});
