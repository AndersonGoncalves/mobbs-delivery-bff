import { randomUUID } from 'crypto';

import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IAdditionalGroupTemplateRepository } from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { BusinessType } from './business-type';
import { DEFAULT_CATALOGS_BY_BUSINESS_TYPE } from './default-catalogs-by-business-type';
import { DEFAULT_RAW_MATERIALS } from './default-raw-materials';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';

export interface SeedDefaultCatalogDeps {
  menuCategoryRepository: IMenuCategoryRepository;
  productRepository: IProductRepository;
  additionalGroupTemplateRepository: IAdditionalGroupTemplateRepository;
  rawMaterialRepository: IRawMaterialRepository;
}

/** specs/0039-onboarding-primeiro-acesso REQ-9 — chamado uma vez, logo após o autocadastro
 * (`RestaurantSignupController`), pra o restaurante já nascer com um catálogo típico do tipo de
 * negócio escolhido, em vez de completamente vazio.
 *
 * specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-11/REQ-12 — os templates de
 * adicionais são criados **antes** das categorias/produtos (ordem invertida da versão original),
 * porque o produto especial de pizzaria (`linkedAdditionalGroupTemplateNames`) precisa dos ids
 * reais dos templates pra montar seu `additionalGroups` como referência (`templateId`), não como
 * grupo inline. Os demais produtos do seed continuam nascendo com `additionalGroups: []`, igual
 * antes — o script continua sem vincular automaticamente por padrão (decisão confirmada com o
 * usuário), só o produto explicitamente marcado no catálogo ganha o vínculo.
 *
 * specs/0049-catalogo-padrao-bebidas-reais REQ-18 — 3ª passada nova, depois das duas acima: agora
 * a dependência é nos dois sentidos (produto -> template, REQ-12; e opção de template -> produto,
 * REQ-18) — resolvida em 3 passos porque nenhuma ordem única resolve os dois ao mesmo tempo:
 * 1) cria templates (sem saber de produtos ainda); 2) cria categorias/produtos (usando ids de
 * template da passada 1 pra linkar produto -> template); 3) volta nos templates que têm opção com
 * `linkedProductName` e completa com o `linkedProductId` real (usando ids de produto da passada 2)
 * — `update()` exige o objeto inteiro do template, não um patch parcial.
 */
export async function seedDefaultCatalog(restaurantId: string, businessType: BusinessType, deps: SeedDefaultCatalogDeps): Promise<void> {
  const catalog = DEFAULT_CATALOGS_BY_BUSINESS_TYPE[businessType];

  const templateIdsByName = new Map<string, string>();
  for (const template of catalog.additionalGroupTemplates) {
    const created = await deps.additionalGroupTemplateRepository.create(restaurantId, {
      name: template.name,
      type: template.type,
      required: template.required,
      minSelections: template.minSelections,
      maxSelections: template.maxSelections,
      // `linkedProductName` ainda não é resolvido aqui (produtos não existem nesta passada) —
      // fica só `name`/`priceDelta`/`imageUrl`, sem vínculo, até a 3ª passada mais abaixo.
      options: template.options.map(({ name, priceDelta, imageUrl }) => ({ name, priceDelta, imageUrl })),
    });
    templateIdsByName.set(template.name, created.id);
  }

  const productIdsByName = new Map<string, string>();
  // Categoria com o mesmo nome aproveita a já criada (ex.: "Lanches" próprio do tipo lanches_gerais + "Lanches"
  // padrão), em vez de duplicar a categoria no cardápio.
  const categoryIdByName = new Map<string, string>();
  for (const { categoryName, products } of catalog.categories) {
    let categoryId = categoryIdByName.get(categoryName);
    if (!categoryId) {
      const category = await deps.menuCategoryRepository.create(restaurantId, categoryName);
      categoryId = category.id;
      categoryIdByName.set(categoryName, categoryId);
    }

    for (const product of products) {
      // Produto de mesmo nome já criado (ex.: "Coxinha" em "Lanches" próprio e padrão) não é duplicado.
      if (productIdsByName.has(product.name)) continue;
      const created = await deps.productRepository.create(restaurantId, {
        menuCategoryId: categoryId,
        name: product.name,
        description: product.description,
        price: product.price,
        isAvailable: true,
        additionalGroups: [],
        // specs/0049-catalogo-padrao-bebidas-reais REQ-17.
        imageUrl: product.imageUrl,
        // specs/0249 S40 — guarda a foto original para o "Restaurar imagem original" da retaguarda.
        defaultImageUrl: product.imageUrl,
        availableAsAdditional: product.availableAsAdditional,
      });
      productIdsByName.set(product.name, created.id);

      const templateNames = product.linkedAdditionalGroupTemplateNames ?? [];
      if (templateNames.length === 0) continue;

      // Precisa de um 2º `update` (em vez de já criar com `additionalGroups` preenchido) porque
      // as referências exigem o `productId` do produto recém-criado (`IProductAdditionalGroupReference`).
      await deps.productRepository.update(created.id, {
        additionalGroups: templateNames
          .map((name) => templateIdsByName.get(name))
          .filter((templateId): templateId is string => templateId !== undefined)
          .map((templateId) => ({ id: randomUUID(), productId: created.id, templateId })),
      });
    }
  }

  // Matérias-primas padrão (queijo, ovos, etc.), iguais pra todo ramo; nascem sem preço de adicional.
  for (const material of DEFAULT_RAW_MATERIALS) {
    await deps.rawMaterialRepository.create(
      restaurantId,
      material.name,
      0,
      material.unit,
      undefined,
      undefined,
      undefined,
      material.imageUrl,
    );
  }

  // specs/0049-catalogo-padrao-bebidas-reais REQ-18 — 3ª passada: só reenvia os templates que
  // realmente têm alguma opção com `linkedProductName` (a maioria não tem, e não precisa de um
  // 2º `update` à toa).
  for (const template of catalog.additionalGroupTemplates) {
    const hasLinkedOption = template.options.some((option) => option.linkedProductName !== undefined);
    if (!hasLinkedOption) continue;

    const templateId = templateIdsByName.get(template.name);
    if (!templateId) continue;

    await deps.additionalGroupTemplateRepository.update(templateId, {
      name: template.name,
      type: template.type,
      required: template.required,
      minSelections: template.minSelections,
      maxSelections: template.maxSelections,
      options: template.options.map(({ name, priceDelta, linkedProductName, imageUrl }) => ({
        name,
        priceDelta,
        imageUrl,
        linkedProductId: linkedProductName ? productIdsByName.get(linkedProductName) : undefined,
      })),
    });
  }
}
