import { IProductAdditionalGroup } from '../../catalog/domain/entities/product.entity';
import { findInvalidSelectionGroup, selectionRuleMessage } from './find-invalid-selection-group';

const option = (name: string, nested?: IProductAdditionalGroup[]) => ({ id: name, groupId: 'g', name, priceDelta: 0, nestedAdditionalGroups: nested });
const group = (name: string, min: number, max: number, options: ReturnType<typeof option>[]) =>
  ({ id: name, productId: 'p', name, type: 'adicionar', required: min > 0, minSelections: min, maxSelections: max, options }) as IProductAdditionalGroup;
const pick = (groupName: string, optionName: string, nestedSelections?: ReturnType<typeof base>[]) => ({ ...base(groupName, optionName), nestedSelections });
const base = (groupName: string, optionName: string) => ({ groupName, optionName, priceDelta: 0 });

describe('findInvalidSelectionGroup', () => {
  const size = group('Tamanho', 1, 1, [option('P'), option('G')]);

  it('obrigatório sem escolha é inválido; com escolha é válido', () => {
    expect(findInvalidSelectionGroup([size], [])).toBe(size);
    expect(findInvalidSelectionGroup([size], [pick('Tamanho', 'P')])).toBeNull();
  });

  it('acima do máximo é inválido; opcional vazio é válido', () => {
    expect(findInvalidSelectionGroup([size], [pick('Tamanho', 'P'), pick('Tamanho', 'G')])).toBe(size);
    expect(findInvalidSelectionGroup([group('Extra', 0, 2, [option('Queijo')])], [])).toBeNull();
  });

  it('mesma opção repetida é inválida', () => {
    const extra = group('Extra', 0, 2, [option('Queijo'), option('Bacon')]);
    expect(findInvalidSelectionGroup([extra], [pick('Extra', 'Queijo'), pick('Extra', 'Queijo')])).toBe(extra);
  });

  it('mensagem da regra: número fixo ou faixa', () => {
    expect(selectionRuleMessage(size)).toBe('Escolha 1 opção em "Tamanho"');
    expect(selectionRuleMessage(group('Extra', 0, 2, []))).toBe('Escolha de 0 a 2 opções em "Extra"');
  });

  it('confere o grupo aninhado só da opção escolhida', () => {
    const combo = group('Combo', 1, 1, [option('Com bebida', [size]), option('Sem bebida')]);
    expect(findInvalidSelectionGroup([combo], [pick('Combo', 'Com bebida')])).toBe(size);
    expect(findInvalidSelectionGroup([combo], [pick('Combo', 'Com bebida', [base('Tamanho', 'G')])])).toBeNull();
    expect(findInvalidSelectionGroup([combo], [pick('Combo', 'Sem bebida')])).toBeNull();
  });
});
