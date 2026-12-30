import { z } from 'zod';

import { IProductAdditionalGroup, IProductAdditionalOption } from '../domain/entities/product.entity';
import { paginationQuerySchema } from '../../../shared/http/pagination';

// specs/0115-categoria-foto-dias-ativos/specs/0116-ajustes-cadastro-produto — mesmo conjunto de
// valores de `restaurants.schemas.ts` (`dayOfWeek`), reaproveitado aqui.
const dayOfWeekSchema = z.enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);

// specs/0007-cadastro-produtos REQ-1.
export const menuCategoryNameSchema = z.object({ name: z.string().min(1) });

// specs/0115-categoria-foto-dias-ativos REQ-1/REQ-4 — PUT .../menu-categories/:id.
export const menuCategoryUpdateSchema = z.object({
  name: z.string().min(1),
  imageUrl: z.string().url().optional(),
  activeDays: z.array(dayOfWeekSchema).optional(),
});

// specs/0061-categoria-ativa-inativa — mesmo padrão de `setProductAvailableSchema`.
export const setMenuCategoryActiveSchema = z.object({ isActive: z.boolean() });

export const reorderMenuCategoriesSchema = z.object({ orderedIds: z.array(z.string().min(1)).min(1) });

// REQ-6: árvore recursiva de adicionais (produto composto, arquétipo 4) — precisa de `z.lazy()`.
// `nestedAdditionalGroups` sempre usa `productAdditionalGroupInlineSchema` (nunca a referência de
// template) — specs/0025-adicionais-reutilizaveis-remocao, templates só valem pra grupos de 1º
// nível (plan.md §Arquitetura da solução).
const productAdditionalOptionSchema: z.ZodType<IProductAdditionalOption> = z.lazy(() =>
  z
    .object({
      id: z.string().min(1),
      groupId: z.string().min(1),
      name: z.string().min(1),
      // specs/0044-promocoes-produtos (follow-up) — obrigatório quando NÃO tem
      // `linkedProductId` (preço livre digitado pelo operador); deve vir ausente quando TEM,
      // porque nesse caso o preço é sempre resolvido "ao vivo" a partir do produto vinculado
      // (`resolveOptionLinkedProduct`), nunca armazenado (validado abaixo).
      priceDelta: z.number().optional(),
      rawMaterialId: z.string().min(1).optional(),
      // specs/0041-item-adicional-vinculado-produto REQ-1/REQ-2 — referência opcional a um
      // Product já cadastrado (`availableAsAdditional: true`), mutuamente exclusiva com
      // `rawMaterialId` (validado abaixo, mesma regra também em `additional-group-template.
      // schemas.ts` pro lado do template reutilizável).
      linkedProductId: z.string().min(1).optional(),
      nestedAdditionalGroups: z.array(productAdditionalGroupInlineSchema).default([]),
      // specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login REQ-3 — corrige
      // `specs/0029` REQ-3: a foto é da opção, não do grupo (`productAdditionalGroupInlineSchema`
      // abaixo perdeu o campo).
      imageUrl: z.string().url().optional(),
      description: z.string().max(300).optional(),
    })
    .refine((data) => !(data.rawMaterialId && data.linkedProductId), {
      message: 'Uma opção não pode ter rawMaterialId e linkedProductId ao mesmo tempo',
      path: ['linkedProductId'],
    })
    .refine((data) => data.linkedProductId || data.rawMaterialId || data.priceDelta !== undefined, {
      message: 'priceDelta é obrigatório quando a opção não tem linkedProductId nem rawMaterialId',
      path: ['priceDelta'],
    })
    .refine((data) => (!data.linkedProductId && !data.rawMaterialId) || data.priceDelta === undefined, {
      message: 'priceDelta não deve ser enviado quando a opção tem linkedProductId ou rawMaterialId (preço é resolvido do vínculo)',
      path: ['priceDelta'],
    }),
);

// specs/0025-adicionais-reutilizaveis-remocao REQ-8/REQ-10 — `type` distingue "adicionar"
// (padrão, opções custam extra) de "remover" (opções excluem um ingrediente padrão do produto,
// sempre `priceDelta: 0`).
const productAdditionalGroupInlineSchema: z.ZodType<IProductAdditionalGroup> = z.lazy(() =>
  z
    .object({
      id: z.string().min(1),
      productId: z.string().min(1),
      name: z.string().min(1),
      type: z.enum(['adicionar', 'remover']).default('adicionar'),
      required: z.boolean(),
      minSelections: z.number().int().nonnegative(),
      maxSelections: z.number().int().positive(),
      options: z.array(productAdditionalOptionSchema).default([]),
    })
    .superRefine((data, ctx) => {
      if (data.type === 'remover') {
        data.options.forEach((option, index) => {
          if (option.priceDelta !== undefined && option.priceDelta !== 0) {
            ctx.addIssue({
              code: 'custom',
              path: ['options', index, 'priceDelta'],
              message: 'Opção de grupo "remover" não pode ter preço adicional diferente de 0',
            });
          }
        });
      }

      // Mesma regra de `additional-group-template.schemas.ts` — `required` é decorativo pra quem
      // consome (só `minSelections` decide se o grupo pode ficar vazio), aplicada em todo nível
      // (`z.lazy()` recursivo cobre `nestedAdditionalGroups` automaticamente).
      if (data.required && data.minSelections < 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['minSelections'],
          message: 'Grupo obrigatório precisa de Min. seleções >= 1',
        });
      }
      // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-15 — achado real do usuário:
      // dava pra salvar um grupo com "Máx. seleções" maior que a quantidade de opções cadastradas
      // (ex.: max 5, só 2 opções), deixando o cliente nunca conseguir esgotar o limite.
      if (data.options.length < data.maxSelections) {
        ctx.addIssue({
          code: 'custom',
          path: ['maxSelections'],
          message: 'Máx. seleções não pode ser maior que a quantidade de opções cadastradas',
        });
      }
      if (!data.required && data.minSelections >= 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['required'],
          message: 'Min. seleções >= 1 exige que o grupo esteja marcado como obrigatório',
        });
      }
    }),
);

// REQ-2/REQ-3 — grupo **vinculado** a um `AdditionalGroupTemplate`. Bug real corrigido aqui: o
// `AdditionalGroupBuilder.tsx` (web) manda `templateId` JUNTO com os campos resolvidos (nome/
// opções/etc — pra já mostrar o preview antes de salvar), não só os 3 campos da referência. Sem
// `.strict()` (e verificado ANTES do schema inline no `z.union`), qualquer objeto com `templateId`
// válido cai aqui — os campos extras (nome/opções resolvidos) são ignorados/descartados no parse,
// o que é o comportamento certo: quem manda a verdade pra um grupo vinculado é sempre o template,
// nunca o que o cliente mandou. Com `.strict()` (versão anterior), um payload com campos extras
// falhava essa branch e caía no schema inline — que não tem `templateId` no shape e descarta
// esse campo ao validar, perdendo o vínculo silenciosamente no primeiro salvamento.
const productAdditionalGroupReferenceSchema = z.object({
  id: z.string().min(1),
  productId: z.string().min(1),
  templateId: z.string().min(1),
});

const productAdditionalGroupSchema = z.union([productAdditionalGroupReferenceSchema, productAdditionalGroupInlineSchema]);

// REQ-4: preço e categoria válida são obrigatórios pra salvar — validados aqui, nunca só no
// formulário do lado do cliente (mesma regra de "nunca confiar só no client" de outras specs).
//
// Base sem `.refine()` (`ZodEffects` não tem `.partial()`) — `saveProductSchema`/
// `updateProductSchema` abaixo aplicam a validação de horário cada um por cima da sua própria
// versão (completa/parcial) do objeto base.
const productSchemaShape = {
  menuCategoryId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  imageUrl: z.string().url().optional(),
  // specs/0109-galeria-fotos-produto REQ-1/REQ-5 — até 5 fotos; images[0] é a principal.
  images: z.array(z.string().url()).max(5).optional(),
  price: z.number().positive(),
  isAvailable: z.boolean().default(true),
  additionalGroups: z.array(productAdditionalGroupSchema).default([]),
  // specs/0028-destaques-vendidos-banners REQ-3.
  isFeatured: z.boolean().default(false),
  // specs/0041-item-adicional-vinculado-produto REQ-1.
  availableAsAdditional: z.boolean().default(false),
  // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — `.optional()` de propósito
  // (mesmo padrão de `defaultProductImageUrl`): ausente = feito sob demanda, sem controle.
  stockQuantity: z.number().int().nonnegative().optional(),
  minimumStockAlert: z.number().nonnegative().optional(),
  tracksStock: z.boolean().default(false),
  // specs/0116-ajustes-cadastro-produto.
  posId: z.string().optional(),
  cost: z.number().nonnegative().optional(),
  ncmCode: z.string().optional(),
  // specs/0207-dados-fiscais-cadastro REQ-6/REQ-7/REQ-8 — `unit` tem default (REQ-9: produto
  // novo já nasce `UN`; backfill de produto antigo sem o campo é no schema Mongoose/repository).
  cestCode: z.string().optional(),
  gtin: z.string().optional(),
  unit: z.enum(['UN', 'KG', 'L', 'CX', 'PC', 'M']).default('UN'),
  // specs/0379 REQ-1/D8 — normalizado por `normalizeSoldByWeightProduct` (catalog/domain) antes de gravar.
  soldByWeight: z.boolean().optional(),
  minimumChargeKg: z.number().positive().max(50).nullable().optional(),
  activeDays: z.array(dayOfWeekSchema).optional(),
  isAlcoholic: z.boolean().default(false),
  // specs/0287 REQ-1 — cardápio do salão (QR Code, PDF e totem).
  showInTableMenu: z.boolean().default(true),
  // specs/0287 REQ-4 — cardápio de delivery do app.
  showInDeliveryMenu: z.boolean().default(true),
  scheduleStartTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  scheduleEndTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  // specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-2.
  isBestSeller: z.boolean().default(false),
  isSuggestedInCart: z.boolean().default(false),
  // specs/0187-kds-cozinha REQ-18 — texto livre, opcional (sem taxonomia fixa do sistema).
  kitchenStation: z.string().optional(),
};

// REQ-12/mesmo espírito de `restaurants.schemas.ts` (businessHours) — evita salvar uma janela
// invertida que nunca bateria com nenhum horário (produto ficaria sempre escondido por engano).
function refineSchedule<T extends { scheduleStartTime?: string; scheduleEndTime?: string }>(schema: z.ZodType<T>) {
  return schema.refine((product) => !product.scheduleStartTime || !product.scheduleEndTime || product.scheduleEndTime > product.scheduleStartTime, {
    message: 'Horário fim deve ser depois do horário início',
    path: ['scheduleEndTime'],
  });
}

export const saveProductSchema = refineSchedule(z.object(productSchemaShape));

export const updateProductSchema = refineSchedule(z.object(productSchemaShape).partial());

export const setProductAvailableSchema = z.object({ isAvailable: z.boolean() });

// specs/0028-destaques-vendidos-banners REQ-3 — mesmo padrão de `reorderMenuCategoriesSchema`.
export const reorderFeaturedProductsSchema = z.object({ orderedIds: z.array(z.string().min(1)).min(1) });

// specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-2/REQ-9 — mesmo padrão de
// `reorderFeaturedProductsSchema`.
export const reorderBestSellersSchema = z.object({ orderedIds: z.array(z.string().min(1)).min(1) });
export const reorderCartSuggestionsSchema = z.object({ orderedIds: z.array(z.string().min(1)).min(1) });

// specs/0026-selecao-clonar-excluir-busca-web REQ-7 — query params chegam sempre como string.
export const listProductsQuerySchema = z
  .object({
    name: z.string().min(1).optional(),
    isAvailable: z.enum(['true', 'false']).optional(),
    // specs/0294-filtro-cardapio-lista-produtos.
    menu: z.enum(['delivery', 'salao']).optional(),
  })
  .merge(paginationQuerySchema);

// specs/0371 — importação por planilha: o navegador manda as células cruas (o servidor valida tudo em `import-catalog.ts`).
const importCellSchema = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]).optional();
export const importCatalogSchema = z.object({
  dryRun: z.boolean().default(true),
  products: z
    .array(
      z.object({
        row: z.number().int().positive(),
        category: importCellSchema,
        name: importCellSchema,
        description: importCellSchema,
        price: importCellSchema,
        posId: importCellSchema,
        delivery: importCellSchema,
        salon: importCellSchema,
        available: importCellSchema,
        groups: importCellSchema,
      }),
    )
    .max(2000),
  additionals: z
    .array(
      z.object({
        row: z.number().int().positive(),
        group: importCellSchema,
        option: importCellSchema,
        priceExtra: importCellSchema,
        min: importCellSchema,
        max: importCellSchema,
      }),
    )
    .max(2000)
    .default([]),
});
