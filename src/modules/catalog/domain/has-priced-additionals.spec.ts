import { hasPricedAdditionals } from './has-priced-additionals';
import { IProductAdditionalGroup, IProductAdditionalOption } from './entities/product.entity';

function option(overrides: Partial<IProductAdditionalOption> = {}): IProductAdditionalOption {
  return { id: 'op-1', groupId: 'g-1', name: 'Opção', priceDelta: 0, ...overrides };
}

function group(options: IProductAdditionalOption[]): IProductAdditionalGroup {
  return { id: 'g-1', productId: 'p-1', name: 'Grupo', type: 'adicionar', required: false, minSelections: 0, maxSelections: 3, options };
}

describe('specs/0253 AC-1 — hasPricedAdditionals', () => {
  it('sem grupos ou só com opções a R$ 0,00: false', () => {
    expect(hasPricedAdditionals(undefined)).toBe(false);
    expect(hasPricedAdditionals([])).toBe(false);
    expect(hasPricedAdditionals([group([option(), option({ id: 'op-2', priceDelta: undefined })])])).toBe(false);
  });

  it('uma opção com valor: true', () => {
    expect(hasPricedAdditionals([group([option(), option({ id: 'op-2', priceDelta: 3 })])])).toBe(true);
  });

  it('valor só num grupo dentro de uma opção (produto composto): true', () => {
    const nested = group([option({ id: 'op-n', priceDelta: 2.5 })]);
    expect(hasPricedAdditionals([group([option({ nestedAdditionalGroups: [nested] })])])).toBe(true);
  });
});
