import { randomUUID } from 'node:crypto';

import { IAdditionalGroupTemplate, IAdditionalGroupTemplateOption } from '../../additional-group-templates/domain/entities/additional-group-template.entity';
import {
  IAdditionalGroupTemplateRepository,
  NewAdditionalGroupTemplateOptionInput,
} from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { IMenuCategory } from './entities/menu-category.entity';
import { IProduct, IProductAdditionalGroupInput } from './entities/product.entity';
import { IMenuCategoryRepository } from './repositories/menu-category.repository.interface';
import { IProductRepository, NewProductInput, ProductUpdateInput } from './repositories/product.repository.interface';

/**
 * specs/0371 — importação do cardápio por planilha (abas "Produtos" e "Adicionais"). O navegador só lê as células; toda a
 * validação e o casamento com o que já existe ficam aqui (REQ-9). Nunca apaga nada (REQ-8): categoria, produto e grupo
 * com o mesmo nome (sem diferenciar maiúsculas nem espaços extras) são atualizados; o resto é criado.
 */

/** Valor cru de uma célula, como o navegador leu. */
export type CellValue = string | number | boolean | null | undefined;

export interface ImportProductRow {
  row: number;
  category?: CellValue;
  name?: CellValue;
  description?: CellValue;
  price?: CellValue;
  posId?: CellValue;
  delivery?: CellValue;
  salon?: CellValue;
  available?: CellValue;
  groups?: CellValue;
}

export interface ImportAdditionalRow {
  row: number;
  group?: CellValue;
  option?: CellValue;
  priceExtra?: CellValue;
  min?: CellValue;
  max?: CellValue;
}

export type ImportSheet = 'Produtos' | 'Adicionais';

export interface ImportError {
  sheet: ImportSheet;
  row: number;
  message: string;
}

export interface ImportSummary {
  categories: { created: string[]; existing: number };
  products: { created: number; updated: number };
  groups: { created: string[]; updated: string[] };
  errors: ImportError[];
  applied: boolean;
}

export interface ImportCatalogDeps {
  menuCategoryRepository: IMenuCategoryRepository;
  productRepository: IProductRepository;
  additionalGroupTemplateRepository: IAdditionalGroupTemplateRepository;
}

export const MAX_IMPORT_ROWS = 2000;

/** Chave de comparação de nomes: sem diferença de maiúsculas e de espaços extras. */
export function nameKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

function text(value: CellValue): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().replace(/\s+/g, ' ');
}

/** "29,90", "29.90", "R$ 1.299,90" ou número da célula → número; `undefined` se vazio; `NaN` se inválido. */
export function parseMoney(value: CellValue): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) / 100 : Number.NaN;
  let raw = text(value).replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!raw) return undefined;
  if (raw.includes(',')) raw = raw.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(raw)) return Number.NaN;
  return Math.round(Number(raw) * 100) / 100;
}

/** Sim/Não → boolean; `undefined` se vazio; `null` se não reconhecido. */
export function parseYesNo(value: CellValue): boolean | undefined | null {
  if (typeof value === 'boolean') return value;
  const raw = nameKey(text(value));
  if (!raw) return undefined;
  if (['sim', 's', 'x', 'true', '1', 'yes'].includes(raw)) return true;
  if (['não', 'nao', 'n', 'false', '0', 'no'].includes(raw)) return false;
  return null;
}

function parseCount(value: CellValue): number | undefined {
  if (typeof value === 'number') return Number.isInteger(value) ? value : Number.NaN;
  const raw = text(value);
  if (!raw) return undefined;
  return /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
}

interface PlannedGroup {
  key: string;
  name: string;
  row: number;
  min: number;
  max: number;
  options: { name: string; priceDelta: number; row: number }[];
}

interface PlannedProduct {
  row: number;
  categoryKey: string;
  categoryName: string;
  name: string;
  description?: string;
  price: number;
  posId?: string;
  showInDeliveryMenu?: boolean;
  showInTableMenu?: boolean;
  isAvailable?: boolean;
  groupKeys: string[];
}

function planGroups(rows: ImportAdditionalRow[], errors: ImportError[]): Map<string, PlannedGroup> {
  const groups = new Map<string, PlannedGroup>();
  const minMaxSet = new Set<string>();
  for (const row of rows) {
    const groupName = text(row.group);
    const optionName = text(row.option);
    const priceExtra = parseMoney(row.priceExtra);
    const min = parseCount(row.min);
    const max = parseCount(row.max);
    const add = (message: string) => errors.push({ sheet: 'Adicionais', row: row.row, message });
    if (!groupName && !optionName && priceExtra === undefined && min === undefined && max === undefined) continue;
    if (!groupName) { add('nome do grupo obrigatório'); continue; }
    if (!optionName) { add(`opção obrigatória no grupo "${groupName}"`); continue; }
    if (priceExtra !== undefined && (Number.isNaN(priceExtra) || priceExtra < 0)) { add(`preço extra inválido: "${text(row.priceExtra)}" (use, por exemplo, 8,00)`); continue; }
    if (min !== undefined && Number.isNaN(min)) { add(`mínimo inválido: "${text(row.min)}" (use um número inteiro, como 0 ou 1)`); continue; }
    if (max !== undefined && Number.isNaN(max)) { add(`máximo inválido: "${text(row.max)}" (use um número inteiro, como 1 ou 3)`); continue; }

    const key = nameKey(groupName);
    let group = groups.get(key);
    if (!group) {
      group = { key, name: groupName, row: row.row, min: 0, max: 1, options: [] };
      groups.set(key, group);
    }
    if ((min !== undefined || max !== undefined) && !minMaxSet.has(key)) {
      minMaxSet.add(key);
      group.min = min ?? 0;
      group.max = max ?? 1;
    }
    if (group.options.some((option) => nameKey(option.name) === nameKey(optionName))) {
      add(`opção "${optionName}" repetida no grupo "${group.name}"`);
      continue;
    }
    group.options.push({ name: optionName, priceDelta: priceExtra ?? 0, row: row.row });
  }

  for (const group of groups.values()) {
    const add = (message: string) => errors.push({ sheet: 'Adicionais', row: group.row, message });
    if (group.max < 1) add(`grupo "${group.name}": o máximo precisa ser pelo menos 1`);
    else if (group.min > group.max) add(`grupo "${group.name}": o mínimo (${group.min}) não pode ser maior que o máximo (${group.max})`);
    else if (group.max > group.options.length) add(`grupo "${group.name}": o máximo (${group.max}) não pode ser maior que a quantidade de opções (${group.options.length})`);
  }
  return groups;
}

function planProducts(
  rows: ImportProductRow[],
  sheetGroups: Map<string, PlannedGroup>,
  templatesByKey: Map<string, IAdditionalGroupTemplate>,
  errors: ImportError[],
): PlannedProduct[] {
  const planned: PlannedProduct[] = [];
  const seen = new Map<string, number>();
  for (const row of rows) {
    const category = text(row.category);
    const name = text(row.name);
    const description = text(row.description);
    const price = parseMoney(row.price);
    const posId = text(row.posId);
    const groupsCell = text(row.groups);
    const add = (message: string) => errors.push({ sheet: 'Produtos', row: row.row, message });
    if (!category && !name && !description && price === undefined && !posId && !groupsCell) continue;

    const before = errors.length;
    if (!category) add('categoria obrigatória');
    if (!name) add('nome do produto obrigatório');
    if (price === undefined) add('preço obrigatório');
    else if (Number.isNaN(price) || price <= 0) add(`preço inválido: "${text(row.price)}" (use, por exemplo, 29,90)`);
    const yesNo = (value: CellValue, column: string) => {
      const parsed = parseYesNo(value);
      if (parsed === null) add(`"${column}" deve ser Sim ou Não (veio "${text(value)}")`);
      return parsed ?? undefined;
    };
    const showInDeliveryMenu = yesNo(row.delivery, 'Vende no delivery');
    const showInTableMenu = yesNo(row.salon, 'Vende no salão');
    const isAvailable = yesNo(row.available, 'Disponível');

    const groupKeys: string[] = [];
    for (const groupName of groupsCell.split(';').map((part) => part.trim()).filter(Boolean)) {
      const key = nameKey(groupName);
      if (!sheetGroups.has(key) && !templatesByKey.has(key)) add(`grupo de adicionais "${groupName}" não existe na aba Adicionais`);
      else if (!groupKeys.includes(key)) groupKeys.push(key);
    }

    if (category && name) {
      const productKey = `${nameKey(category)}\u0000${nameKey(name)}`;
      const firstRow = seen.get(productKey);
      if (firstRow !== undefined) add(`produto "${name}" repetido na categoria "${category}" (já está na linha ${firstRow})`);
      else seen.set(productKey, row.row);
    }
    if (errors.length > before) continue;

    planned.push({
      row: row.row,
      categoryKey: nameKey(category),
      categoryName: category,
      name,
      description: description || undefined,
      price: price as number,
      posId: posId || undefined,
      showInDeliveryMenu,
      showInTableMenu,
      isAvailable,
      groupKeys,
    });
  }
  return planned;
}

/** Opções do grupo existente + as da planilha: mesma opção (nome) tem o preço atualizado; nenhuma é tirada (REQ-8). */
function mergeOptions(existing: IAdditionalGroupTemplateOption[], fromSheet: PlannedGroup['options']): NewAdditionalGroupTemplateOptionInput[] {
  const merged: NewAdditionalGroupTemplateOptionInput[] = existing.map((option) => {
    const copy: Partial<IAdditionalGroupTemplateOption> = { ...option };
    delete copy.id;
    delete copy.templateId;
    return copy as NewAdditionalGroupTemplateOptionInput;
  });
  for (const option of fromSheet) {
    const index = merged.findIndex((current) => nameKey(current.name) === nameKey(option.name));
    if (index < 0) merged.push({ name: option.name, priceDelta: option.priceDelta });
    else if (!merged[index].linkedProductId && !merged[index].rawMaterialId) merged[index] = { ...merged[index], priceDelta: option.priceDelta };
  }
  return merged;
}

/** Grupos do produto no formato de escrita: referência a grupo reutilizável vira `{id, productId, templateId}`. */
function toWritableGroups(product: IProduct): IProductAdditionalGroupInput[] {
  return product.additionalGroups.map((group) => {
    if (group.templateId) return { id: group.id, productId: product.id, templateId: group.templateId };
    return {
      ...group,
      options: group.options.map((option) => {
        const copy = { ...option };
        delete copy.stockAvailable;
        return copy;
      }),
    };
  });
}

export async function importCatalog(
  restaurantId: string,
  input: { products: ImportProductRow[]; additionals: ImportAdditionalRow[]; dryRun: boolean },
  deps: ImportCatalogDeps,
): Promise<ImportSummary> {
  const errors: ImportError[] = [];
  const [categories, products, templates] = await Promise.all([
    deps.menuCategoryRepository.listByRestaurant(restaurantId),
    deps.productRepository.listByRestaurant(restaurantId),
    deps.additionalGroupTemplateRepository.listByRestaurant(restaurantId),
  ]);
  const templatesByKey = new Map(templates.map((template) => [nameKey(template.name), template]));

  const sheetGroups = planGroups(input.additionals, errors);
  for (const group of sheetGroups.values()) {
    const existing = templatesByKey.get(group.key);
    if (existing && existing.type === 'remover') {
      errors.push({ sheet: 'Adicionais', row: group.row, message: `já existe um grupo "${existing.name}" de remover ingredientes; use outro nome` });
    }
  }
  const plannedProducts = planProducts(input.products, sheetGroups, templatesByKey, errors);
  if (plannedProducts.length === 0 && errors.length === 0) {
    errors.push({ sheet: 'Produtos', row: 2, message: 'nenhum produto encontrado na aba Produtos' });
  }
  errors.sort((a, b) => (a.sheet === b.sheet ? a.row - b.row : a.sheet === 'Produtos' ? -1 : 1));

  const categoriesByKey = new Map(categories.map((category) => [nameKey(category.name), category as IMenuCategory]));
  const productsByKey = new Map(products.map((product) => [`${product.menuCategoryId}\u0000${nameKey(product.name)}`, product]));

  const newCategoryNames: string[] = [];
  for (const product of plannedProducts) {
    if (!categoriesByKey.has(product.categoryKey) && !newCategoryNames.some((name) => nameKey(name) === product.categoryKey)) {
      newCategoryNames.push(product.categoryName);
    }
  }
  const existingCategoryCount = new Set(plannedProducts.filter((p) => categoriesByKey.has(p.categoryKey)).map((p) => p.categoryKey)).size;
  const isUpdate = (product: PlannedProduct) => {
    const category = categoriesByKey.get(product.categoryKey);
    return !!category && productsByKey.has(`${category.id}\u0000${nameKey(product.name)}`);
  };
  const updatedCount = plannedProducts.filter(isUpdate).length;
  const summary: ImportSummary = {
    categories: { created: newCategoryNames, existing: existingCategoryCount },
    products: { created: plannedProducts.length - updatedCount, updated: updatedCount },
    groups: {
      created: [...sheetGroups.values()].filter((group) => !templatesByKey.has(group.key)).map((group) => group.name),
      updated: [...sheetGroups.values()].filter((group) => templatesByKey.has(group.key)).map((group) => templatesByKey.get(group.key)!.name),
    },
    errors,
    applied: false,
  };
  if (input.dryRun || errors.length > 0) return summary;

  // 1) Grupos reutilizáveis.
  const templateIdByKey = new Map(templates.map((template) => [nameKey(template.name), template.id]));
  for (const group of sheetGroups.values()) {
    const existing = templatesByKey.get(group.key);
    const options = mergeOptions(existing?.options ?? [], group.options);
    const payload = {
      name: existing?.name ?? group.name,
      type: 'adicionar' as const,
      required: group.min >= 1,
      minSelections: group.min,
      maxSelections: Math.min(group.max, options.length),
      options,
    };
    const saved = existing
      ? await deps.additionalGroupTemplateRepository.update(existing.id, payload)
      : await deps.additionalGroupTemplateRepository.create(restaurantId, payload);
    templateIdByKey.set(group.key, saved.id);
  }

  // 2) Categorias novas, na ordem em que aparecem na planilha.
  for (const name of newCategoryNames) {
    const created = await deps.menuCategoryRepository.create(restaurantId, name);
    categoriesByKey.set(nameKey(name), created);
  }

  // 3) Produtos: existente é atualizado só nos campos preenchidos; novo é criado com os padrões do cadastro.
  for (const product of plannedProducts) {
    const category = categoriesByKey.get(product.categoryKey)!;
    const existing = productsByKey.get(`${category.id}\u0000${nameKey(product.name)}`);
    const templateIds = product.groupKeys.map((key) => templateIdByKey.get(key)!).filter(Boolean);
    if (existing) {
      const update: ProductUpdateInput = { price: product.price };
      if (product.description !== undefined) update.description = product.description;
      if (product.posId !== undefined) update.posId = product.posId;
      if (product.showInDeliveryMenu !== undefined) update.showInDeliveryMenu = product.showInDeliveryMenu;
      if (product.showInTableMenu !== undefined) update.showInTableMenu = product.showInTableMenu;
      if (product.isAvailable !== undefined) update.isAvailable = product.isAvailable;
      const linked = new Set(existing.additionalGroups.map((group) => group.templateId).filter(Boolean));
      const missing = templateIds.filter((id) => !linked.has(id));
      if (missing.length > 0) {
        update.additionalGroups = [
          ...toWritableGroups(existing),
          ...missing.map((templateId) => ({ id: randomUUID(), productId: existing.id, templateId })),
        ];
      }
      await deps.productRepository.update(existing.id, update);
    } else {
      const create: NewProductInput = {
        menuCategoryId: category.id,
        name: product.name,
        description: product.description,
        price: product.price,
        isAvailable: product.isAvailable ?? true,
        additionalGroups: templateIds.map((templateId) => ({ id: randomUUID(), productId: 'new', templateId })),
        posId: product.posId,
        showInDeliveryMenu: product.showInDeliveryMenu ?? true,
        showInTableMenu: product.showInTableMenu ?? true,
        unit: 'UN',
        isAlcoholic: false,
        isBestSeller: false,
        isSuggestedInCart: false,
        availableAsAdditional: false,
        tracksStock: false,
      };
      await deps.productRepository.create(restaurantId, create);
    }
  }

  summary.applied = true;
  return summary;
}

/** Resumo de uma linha para o histórico de alterações. */
export function describeImport(summary: ImportSummary): string {
  const parts = [
    `${summary.products.created} produto(s) criado(s)`,
    `${summary.products.updated} atualizado(s)`,
    `${summary.categories.created.length} categoria(s) nova(s)`,
    `${summary.groups.created.length + summary.groups.updated.length} grupo(s) de adicionais`,
  ];
  return `Importou o cardápio por planilha: ${parts.join(', ')}`;
}
