import { IProduct, IProductAdditionalGroup } from '../../catalog/domain/entities/product.entity';
import { assertRequiredSelections } from './assert-required-selections';
import { IOrderItem, IOrderItemSelection } from './entities/order.entity';

const option = (name: string, extra: Record<string, unknown> = {}) => ({ id: name, groupId: 'g', name, priceDelta: 0, ...extra });
const group = (name: string, min: number, max: number, options: ReturnType<typeof option>[], extra: Record<string, unknown> = {}) =>
  ({ id: name, productId: 'p-1', name, type: 'adicionar', required: min > 0, minSelections: min, maxSelections: max, options, ...extra }) as IProductAdditionalGroup;
const pick = (groupName: string, optionName: string, nestedSelections: IOrderItemSelection[] = []): IOrderItemSelection => ({ groupName, optionName, priceDelta: 0, nestedSelections });

function check(groups: IProductAdditionalGroup[], selections: IOrderItemSelection[], options = {}) {
  const product = { id: 'p-1', name: 'Pizza', additionalGroups: groups } as IProduct;
  const item = { id: 'i-1', productId: 'p-1', productName: 'x', quantity: 1, unitPrice: 10, selections } as IOrderItem;
  return () => assertRequiredSelections([item], new Map([['p-1', product]]), { stockControlEnabled: false, checkNested: true, ...options });
}

describe('assertRequiredSelections (specs/0354 REQ-3)', () => {
  const size = group('Tamanho', 1, 1, [option('P'), option('G')]);

  it('AC-3: obrigatório omitido ou acima do máximo é recusado, com o nome do produto e do grupo', () => {
    expect(check([size], [])).toThrow('Pizza: Escolha 1 opção em "Tamanho"');
    expect(check([size], [pick('Tamanho', 'P'), pick('Tamanho', 'G')])).toThrow('Tamanho');
    expect(check([size], [pick('Tamanho', 'G')])).not.toThrow();
  });

  it('AC-4: a mesma opção pode repetir (2 sabores = 2x Calabresa)', () => {
    const flavors = group('Sabores', 2, 2, [option('Calabresa'), option('Atum')]);
    expect(check([flavors], [pick('Sabores', 'Calabresa'), pick('Sabores', 'Calabresa')])).not.toThrow();
    expect(check([flavors], [pick('Sabores', 'Calabresa')])).toThrow('Escolha 2 opções em "Sabores"');
  });

  it('AC-4: opcional vazio passa, mesmo em cadastro antigo com mínimo sem "obrigatório"', () => {
    expect(check([group('Extra', 0, 2, [option('Queijo')])], [])).not.toThrow();
    expect(check([group('Extra', 1, 2, [option('Queijo')], { required: false })], [])).not.toThrow();
  });

  it('AC-4: com controle de estoque, o mínimo se limita às opções com saldo', () => {
    const flavors = group('Sabores', 2, 2, [option('Calabresa'), option('Atum', { stockAvailable: false })]);
    const soldOut = group('Bebida', 1, 1, [option('Suco', { stockAvailable: false })]);
    expect(check([flavors, soldOut], [pick('Sabores', 'Calabresa')], { stockControlEnabled: true })).not.toThrow();
    expect(check([flavors], [], { stockControlEnabled: true })).toThrow('Sabores');
    expect(check([flavors], [pick('Sabores', 'Calabresa')])).toThrow('Sabores');
  });

  it('AC-3/AC-4: grupo dentro da opção é conferido no app e ignorado no totem', () => {
    const combo = group('Combo', 1, 1, [option('Com bebida', { nestedAdditionalGroups: [size] }), option('Sem bebida')]);
    expect(check([combo], [pick('Combo', 'Com bebida')])).toThrow('Tamanho');
    expect(check([combo], [pick('Combo', 'Com bebida', [pick('Tamanho', 'G')])])).not.toThrow();
    expect(check([combo], [pick('Combo', 'Sem bebida')])).not.toThrow();
    expect(check([combo], [pick('Combo', 'Com bebida')], { checkNested: false })).not.toThrow();
  });

  it('AC-4: dois grupos com o mesmo nome são conferidos juntos', () => {
    const groups = [group('Sabor', 1, 1, [option('Atum')]), group('Sabor', 1, 1, [option('Atum')])];
    expect(check(groups, [pick('Sabor', 'Atum'), pick('Sabor', 'Atum')])).not.toThrow();
    expect(check(groups, [pick('Sabor', 'Atum')])).toThrow('Sabor');
  });
});
