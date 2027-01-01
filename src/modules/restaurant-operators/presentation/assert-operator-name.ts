import { ConflictError } from 'restify-errors';

import { IRestaurantOperatorRepository } from '../domain/repositories/restaurant-operator.repository.interface';
import { findOperatorNameConflict } from '../domain/operator-name';

/** specs/0389 REQ-1/REQ-3/REQ-4/REQ-6 — recusa (409) nome reservado ou já usado por outro operador ativo da loja. */
export async function assertOperatorNameAvailable(
  operatorRepository: IRestaurantOperatorRepository,
  restaurantId: string,
  name: string,
  exceptId?: string,
): Promise<void> {
  const conflict = findOperatorNameConflict(await operatorRepository.listByRestaurant(restaurantId), name, exceptId);
  if (conflict) throw new ConflictError(conflict.message);
}
