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
    const photos = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.acai_sorveteria.categories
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

  it('specs/0266 AC-1: combinados, temaki e yakisoba da Comida japonesa têm foto própria; Hot Roll ainda sem', () => {
    const combinados = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.comida_japonesa.categories.find((category) => category.categoryName === 'Combinados')!.products;

    expect(combinados.map((product) => [product.name, product.imageUrl?.split('app-imagens/')[1]])).toEqual([
      ['Combinado 10 peças', 'combinado-10-pecas.webp'],
      ['Combinado 20 peças', 'combinado-20-pecas.webp'],
      ['Temaki Salmão', 'temaki-salmao.webp'],
      ['Yakisoba', 'yakisoba.webp'],
      ['Hot Roll', undefined],
    ]);
  });

  it('specs/0257 AC-2: "Marmita Vegetariana" sem ovo e "Marmita Sobrecoxa de Frango" a R$ 20,00', () => {
    const marmitas = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.marmitaria.categories[0].products;
    const vegetariana = marmitas.find((product) => product.name === 'Marmita Vegetariana')!;
    const sobrecoxa = marmitas.find((product) => product.name === 'Marmita Sobrecoxa de Frango')!;

    expect(vegetariana.description).not.toMatch(/ovo/i);
    expect(sobrecoxa).toEqual(expect.objectContaining({ description: 'Arroz, feijão, macarrão e 2 sobrecoxas de frango.', price: 20 }));
  });

  // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-11 — "Lanche" virou "Lanches"
  // (ajuste manual do usuário, fora desta spec, mas replicado aqui pra bater com o código real).
  // "restaurante" soma 4 ramos (várias categorias próprias) — ordem coberta no describe dele, no fim.
  // specs/0249 S19 — Açaí/Sorveteria saiu daqui (sem "Lanches", com "Sorvetes"); coberto no describe dele, no fim.
  it.each(BUSINESS_TYPES.filter((type) => type !== 'restaurante' && type !== 'acai_sorveteria'))('AC-11: tipo "%s" tem as categorias na ordem [própria, Lanches, Bebidas, Sobremesas]', (businessType) => {
    const categoryNames = DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType].categories.map((category) => category.categoryName);

    expect(categoryNames).toHaveLength(4);
    expect(categoryNames.slice(1)).toEqual(['Lanches', 'Bebidas', 'Sobremesas']);
  });

  // Checagem por posição (não por nome): pro tipo "lanches_gerais", a categoria própria (posição
  // 0) já se chama "Lanches" — desde que "Lanche" virou "Lanches" (ajuste manual do usuário), esse
  // tipo específico fica com 2 categorias de nome igual (achado real, sinalizado à parte). Por
  // posição continua correto: `extraCategories()` sempre entra em [1]="Lanches" (extra, vazia),
  // [2]="Bebidas" (com produtos, REQ-17), [3]="Sobremesas" (vazia) — não depende do nome bater.
  it('AC-11: as categorias extras "Lanches" e "Sobremesas" trazem os produtos básicos, em todos os tipos', () => {
    for (const businessType of BUSINESS_TYPES) {
      const categories = DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType].categories;
      // `lanches_gerais` tem uma categoria "Lanches" própria além da padrão; as duas somam os produtos.
      const productsOf = (categoryName: string) =>
        categories.filter((category) => category.categoryName === categoryName).flatMap((category) => category.products.map((product) => product.name));
      // specs/0249 S19 — Açaí/Sorveteria não traz mais "Lanches".
      if (businessType !== 'acai_sorveteria') {
        expect(productsOf('Lanches')).toEqual(expect.arrayContaining(['Coxinha de frango', 'Risole de carne']));
      }
      expect(productsOf('Sobremesas')).toEqual(expect.arrayContaining(['Pudim de leite']));
    }
  });

  it('AC-20: ao cadastrar "lanches_gerais" não cria duas categorias "Lanches" nem duplica a "Coxinha" já existente', async () => {
    const deps = buildDeps();

    await seedDefaultCatalog('r-1', 'lanches_gerais', deps);

    const categoryNames = (deps.menuCategoryRepository.create as jest.Mock).mock.calls.map((call) => call[1]);
    expect(categoryNames.filter((name) => name === 'Lanches')).toHaveLength(1);
    const productNames = (deps.productRepository.create as jest.Mock).mock.calls.map((call) => call[1].name);
    expect(productNames.filter((name) => name === 'Coxinha')).toHaveLength(1);
    expect(productNames.filter((name) => name === 'Coxinha de frango')).toHaveLength(1);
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

  // Pedido explícito do usuário (27/11/2026) — 8º tipo "restaurante" = pizzaria + hamburgueria +
  // pastelaria + lanches em geral, sem categoria/grupo repetido.
  describe('tipo "restaurante"', () => {
    const ownProductsOf = (businessType: (typeof BUSINESS_TYPES)[number]) =>
      DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType].categories[0].products.map((product) => product.name);

    it('cria as categorias próprias dos 4 ramos + as padrão, cada uma uma vez só', async () => {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', 'restaurante', deps);

      const categoryNames = (deps.menuCategoryRepository.create as jest.Mock).mock.calls.map((call) => call[1]);
      expect(categoryNames).toEqual(['Pizzas', 'Hambúrgueres', 'Pastéis', 'Lanches', 'Bebidas', 'Sobremesas']);
    });

    it('traz todos os produtos de pizzaria, hamburgueria, pastelaria e lanches em geral, sem repetir', async () => {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', 'restaurante', deps);

      const productNames: string[] = (deps.productRepository.create as jest.Mock).mock.calls.map((call) => call[1].name);
      for (const businessType of ['pizzaria', 'hamburgueria', 'pastelaria', 'lanches_gerais'] as const) {
        expect(productNames).toEqual(expect.arrayContaining(ownProductsOf(businessType)));
      }
      expect(productNames).toEqual(expect.arrayContaining(['Coxinha de frango', 'Pudim de leite', 'Coca-Cola 1 litro']));
      expect(new Set(productNames).size).toBe(productNames.length);
    });

    it('grupos de adicionais sem nome repetido: bebidas uma vez, "Adicionais" com nome de cada ramo', async () => {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', 'restaurante', deps);

      const templateNames: string[] = (deps.additionalGroupTemplateRepository.create as jest.Mock).mock.calls.map((call) => call[1].name);
      expect(new Set(templateNames).size).toBe(templateNames.length);
      expect(templateNames).toEqual(
        expect.arrayContaining(['Tamanho', 'Bordas', 'Sabores da Pizza', 'Ponto da carne', 'Adicionais do hambúrguer', 'Adicionais do pastel', 'Adicionais do lanche', 'Refri?', 'Bebidas?']),
      );
      expect(templateNames).not.toContain('Adicionais');
    });

    it('"Pizza grande 2 sabores" continua vinculada a Bordas + Sabores da Pizza + Refri?', async () => {
      const deps = buildDeps();

      await seedDefaultCatalog('r-1', 'restaurante', deps);

      expect(deps.productRepository.update).toHaveBeenCalledWith(
        'p-Pizza grande 2 sabores + Refri 1L grátis',
        expect.objectContaining({
          additionalGroups: expect.arrayContaining([
            expect.objectContaining({ templateId: 'agt-Bordas' }),
            expect.objectContaining({ templateId: 'agt-Sabores da Pizza' }),
            expect.objectContaining({ templateId: 'agt-Refri?' }),
          ]),
        }),
      );
    });

    it('não altera o catálogo dos ramos originais (o "Adicionais" da hamburgueria continua com esse nome)', () => {
      const names = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.hamburgueria.additionalGroupTemplates.map((template) => template.name);
      expect(names).toContain('Adicionais');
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
  describe('specs/0249 S19 / 0248 D11: Açaí/Sorveteria', () => {
    const catalog = DEFAULT_CATALOGS_BY_BUSINESS_TYPE.acai_sorveteria;
    const template = (name: string) => catalog.additionalGroupTemplates.find((item) => item.name === name)!;

    it('categorias [Açaí, Sorvetes, Bebidas, Sobremesas], sem "Lanches" (coxinha etc.)', () => {
      expect(catalog.categories.map((category) => category.categoryName)).toEqual(['Açaí', 'Sorvetes', 'Bebidas', 'Sobremesas']);
      const names = catalog.categories.flatMap((category) => category.products.map((product) => product.name));
      expect(names).not.toContain('Coxinha de frango');
    });

    it('"Sorvetes" traz sorvetes com preço', () => {
      const sorvetes = catalog.categories.find((category) => category.categoryName === 'Sorvetes')!.products;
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

      await seedDefaultCatalog('r-1', 'acai_sorveteria', deps);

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
