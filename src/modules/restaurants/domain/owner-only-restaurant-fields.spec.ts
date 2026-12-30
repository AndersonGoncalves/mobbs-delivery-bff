import { changedOwnerOnlyFields } from './owner-only-restaurant-fields';

describe('changedOwnerOnlyFields — listas de produtos/categorias (specs/0290)', () => {
  it('mesma lista (em outra ordem) ou vazia × ausente não conta como mudança', () => {
    expect(changedOwnerOnlyFields({ cashbackCategoryIds: ['b', 'a'], loyaltyProductIds: [] }, { cashbackCategoryIds: ['a', 'b'] })).toEqual([]);
  });

  it('lista diferente conta como mudança (só o dono pode alterar)', () => {
    expect(changedOwnerOnlyFields({ cashbackCategoryIds: ['a', 'c'] }, { cashbackCategoryIds: ['a', 'b'] })).toEqual(['cashbackCategoryIds']);
  });
});

describe('changedOwnerOnlyFields — specs/0380 trava do fechamento do caixa (AC-2)', () => {
  it('mudar a trava exige o dono; ausente vale ligada', () => {
    expect(changedOwnerOnlyFields({ cashRegisterBlockOpenTables: false }, {})).toEqual(['cashRegisterBlockOpenTables']);
    expect(changedOwnerOnlyFields({ cashRegisterBlockOpenTables: true }, {})).toEqual([]);
    expect(changedOwnerOnlyFields({ cashRegisterBlockOpenTables: true }, { cashRegisterBlockOpenTables: false })).toEqual(['cashRegisterBlockOpenTables']);
  });
});
