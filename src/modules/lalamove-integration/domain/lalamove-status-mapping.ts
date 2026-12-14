import type { IOrder, LalamoveDeliveryStatus } from '../../orders/domain/entities/order.entity';
import { isLalamoveDeliveryActive } from '../../orders/domain/entities/order.entity';

/** specs/0307 plan "Domain" — status da Lalamove (https://developers.lalamove.com/#order-flow) → selo. */
export const LALAMOVE_STATUS_MAP: Record<string, LalamoveDeliveryStatus> = {
  ASSIGNING_DRIVER: 'solicitado',
  ON_GOING: 'aceito',
  PICKED_UP: 'coletado',
  COMPLETED: 'entregue',
  CANCELED: 'cancelado',
  REJECTED: 'sem_motorista',
  EXPIRED: 'sem_motorista',
};

export function mapLalamoveStatus(raw: string | undefined): LalamoveDeliveryStatus | null {
  if (!raw) return null;
  return LALAMOVE_STATUS_MAP[raw.toUpperCase()] ?? null;
}

/**
 * specs/0307 REQ-4 — um pedido só tem uma forma de entrega ativa. Devolve o motivo do bloqueio (para
 * a mensagem do 409) ou `null` se o pedido está livre. Entrega Uber/99 cancelada e Lalamove
 * cancelada/sem motorista liberam o pedido.
 */
export function activeDeliveryConflict(order: IOrder): string | null {
  if (order.deliveryMotoboy) return 'Pedido já tem motoboy próprio atribuído';
  if (order.uberDelivery && order.uberDelivery.status !== 'cancelado') return 'Pedido já tem uma entrega Uber despachada';
  if (order.entregaDelivery && order.entregaDelivery.status !== 'cancelado') return 'Pedido já tem uma entrega 99 Entrega despachada';
  if (isLalamoveDeliveryActive(order.lalamoveDelivery)) return 'Pedido já tem uma entrega Lalamove despachada';
  return null;
}
