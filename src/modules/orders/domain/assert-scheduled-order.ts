import { BadRequestError, ConflictError } from 'restify-errors';

import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { isRestaurantOpenNow } from '../../restaurants/domain/is-restaurant-open-now';
import { findSchedulingSlot, isSchedulingEnabled } from '../../restaurants/domain/scheduled-orders';

export const SCHEDULED_SLOT_UNAVAILABLE_MESSAGE = 'Esse horário não está mais disponível. Escolha outro.';

/**
 * specs/0360 REQ-11/REQ-12 (e specs/0055) — confere o agendamento e a loja aberta na criação do pedido. Devolve o
 * horário agendado (ou `undefined` para "o quanto antes"):
 * - com `scheduledFor`: agendamento ligado e horário entre os oferecidos agora (antecedência, dias à frente, intervalo,
 *   horário do dia); a loja pode estar fechada se aceitar agendar assim (senão a lista já vem vazia);
 * - sem `scheduledFor`: recusado no modo "só agendados"; loja fechada → 409, como sempre.
 */
export function assertScheduledOrder(
  restaurant: Pick<IRestaurant, 'isActive' | 'businessHours' | 'scheduledOrders'>,
  scheduledFor: string | undefined,
  now: Date = new Date(),
): Date | undefined {
  if (scheduledFor) {
    if (!isSchedulingEnabled(restaurant)) throw new BadRequestError('Este restaurante não aceita pedidos agendados');
    const requested = new Date(scheduledFor);
    if (Number.isNaN(requested.getTime()) || !findSchedulingSlot(restaurant, requested, now)) {
      throw new BadRequestError(SCHEDULED_SLOT_UNAVAILABLE_MESSAGE);
    }
    return requested;
  }
  if (isSchedulingEnabled(restaurant) && restaurant.scheduledOrders!.mode === 'required') {
    throw new BadRequestError('Escolha o horário do pedido');
  }
  if (!isRestaurantOpenNow(restaurant, now)) throw new ConflictError('Restaurante fechado no momento');
  return undefined;
}
