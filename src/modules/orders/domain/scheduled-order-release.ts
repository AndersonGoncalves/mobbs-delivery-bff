import { IScheduledOrdersSettings } from '../../restaurants/domain/entities/restaurant.entity';
import { localDateKey, localDateTimeToInstant, normalizeScheduledOrders } from '../../restaurants/domain/scheduled-orders';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IOrder } from './entities/order.entity';
import { IOrderRepository } from './repositories/order.repository.interface';

export interface ScheduledOrderRelease {
  printReleaseAt: Date;
  kitchenReleaseAt: Date;
}

/**
 * specs/0360 REQ-22/REQ-23 — quando o cupom automático sai e quando o pedido aparece no KDS, calculado na confirmação
 * (vale a configuração daquele momento). Nunca antes da própria confirmação.
 * - `onConfirm`: cupom ao confirmar; KDS só a partir da meia-noite (fuso da loja) do dia marcado.
 * - `onDay`: os dois a partir da meia-noite do dia marcado.
 * - `beforeTime`: os dois em `horário marcado − tempo`.
 */
export function computeScheduledOrderRelease(
  scheduledFor: Date,
  settings: Partial<IScheduledOrdersSettings> | undefined,
  confirmedAt: Date,
): ScheduledOrderRelease {
  const normalized = normalizeScheduledOrders(settings);
  const startOfDay = localDateTimeToInstant(localDateKey(scheduledFor), 0);
  const notBeforeConfirmation = (instant: Date) => new Date(Math.max(instant.getTime(), confirmedAt.getTime()));

  if (normalized.printTiming === 'onConfirm') {
    return { printReleaseAt: confirmedAt, kitchenReleaseAt: notBeforeConfirmation(startOfDay) };
  }
  if (normalized.printTiming === 'onDay') {
    const release = notBeforeConfirmation(startOfDay);
    return { printReleaseAt: release, kitchenReleaseAt: release };
  }
  const release = notBeforeConfirmation(new Date(scheduledFor.getTime() - normalized.printMinutesBefore * 60_000));
  return { printReleaseAt: release, kitchenReleaseAt: release };
}

/** specs/0360 REQ-23 — pedido que já pode aparecer no KDS/painel de senhas (sem liberação gravada = como hoje). */
export function isKitchenReleased(order: Pick<IOrder, 'kitchenReleaseAt'>, now: Date): boolean {
  return !order.kitchenReleaseAt || new Date(order.kitchenReleaseAt).getTime() <= now.getTime();
}

/**
 * specs/0360 REQ-22/REQ-23 — ao confirmar um agendado (pelo quadro ou pela confirmação manual do pagamento), grava a
 * liberação do cupom e do KDS. Pedido sem `scheduledFor` volta como veio. Falha ao gravar não desfaz a confirmação:
 * sem liberação o pedido segue a regra de hoje (imprime ao confirmar).
 */
export async function releaseScheduledOrder(
  order: IOrder,
  restaurantRepository: Pick<IRestaurantRepository, 'findById'>,
  orderRepository: Pick<IOrderRepository, 'setScheduledRelease'>,
  now: Date = new Date(),
): Promise<IOrder> {
  if (!order.scheduledFor || order.status !== 'confirmado') return order;
  try {
    const restaurant = await restaurantRepository.findById(order.restaurantId);
    const release = computeScheduledOrderRelease(new Date(order.scheduledFor), restaurant?.scheduledOrders, now);
    return (await orderRepository.setScheduledRelease(order.id, release)) ?? order;
  } catch (error) {
    console.error(`[pedido agendado] falha ao gravar a liberação do pedido ${order.id}:`, error);
    return order;
  }
}
