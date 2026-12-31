import { IRestaurantOperator } from './entities/restaurant-operator.entity';
import { duplicateOperatorNameIds, findOperatorNameConflict, normalizeOperatorName } from './operator-name';

function operator(id: string, name: string | undefined, role: IRestaurantOperator['role'] = 'garcom', isActive = true): IRestaurantOperator {
  return { id, restaurantId: 'r1', email: `${id}@exemplo.com`, name, role, isActive, createdAt: new Date() };
}

describe('specs/0389 — nome de operador sem repetir', () => {
  it('REQ-2: ignora maiúsculas, acentos e espaços', () => {
    expect(normalizeOperatorName('  Ána   LIMA ')).toBe('ana lima');
    expect(normalizeOperatorName('ana lima')).toBe(normalizeOperatorName('Ana Lima'));
  });

  it('AC-1/AC-2: "Ana" já cadastrada recusa "ana", " ÁNA " e "Ana  "; aceita "Ana Lima"', () => {
    const list = [operator('a', 'Ana')];
    for (const name of ['Ana', 'ana', ' ÁNA ', 'Ana  ']) {
      const conflict = findOperatorNameConflict(list, name);
      expect(conflict?.kind).toBe('taken');
      expect(conflict?.message).toBe('Já existe um operador com o nome "Ana" (Garçom). Use nome e sobrenome, por exemplo: Ana Souza.');
    }
    expect(findOperatorNameConflict(list, 'Ana Lima')).toBeNull();
  });

  it('AC-3: na edição o próprio operador não conflita consigo; outro com o mesmo nome conflita', () => {
    const list = [operator('a', 'Ana Souza', 'gerente'), operator('b', 'Bruno Costa', 'motoboy')];
    expect(findOperatorNameConflict(list, 'Bruno Costa', 'b')).toBeNull();
    expect(findOperatorNameConflict(list, 'ana souza', 'b')?.message).toBe(
      'Já existe um operador com o nome "Ana Souza" (Gerente). Use outro nome e sobrenome.',
    );
  });

  it('AC-5: "Automático" e "não registrado" são reservados', () => {
    expect(findOperatorNameConflict([], 'Automático')?.kind).toBe('reserved');
    expect(findOperatorNameConflict([], 'automatico')?.kind).toBe('reserved');
    expect(findOperatorNameConflict([], 'não registrado')?.kind).toBe('reserved');
  });

  it('AC-6: nome vazio não conflita e operador inativo libera o nome', () => {
    expect(findOperatorNameConflict([operator('a', '')], '')).toBeNull();
    expect(findOperatorNameConflict([operator('a', 'Ana', 'garcom', false)], 'Ana')).toBeNull();
  });

  it('AC-4: marca os repetidos antigos (só ativos, sem nome não conta)', () => {
    const ids = duplicateOperatorNameIds([
      operator('b1', 'Bruno'), operator('b2', 'bruno '), operator('b3', 'Bruno', 'garcom', false),
      operator('x', undefined), operator('y', undefined), operator('c', 'Carla'),
    ]);
    expect([...ids].sort()).toEqual(['b1', 'b2']);
  });
});
