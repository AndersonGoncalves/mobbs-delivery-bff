import { IOrderItem } from '../../../orders/domain/entities/order.entity';

/**
 * specs/0250-encomendas — encomenda registrada pela retaguarda (ex.: bolo pedido por telefone).
 * Não é um pedido: não cobra, não reserva estoque nem entra no caixa. Vira pedido de balcão pelo
 * PDV (REQ-7), cuja finalização marca a encomenda como `convertida` (REQ-8).
 */
export type EncomendaStatus = 'pendente' | 'convertida' | 'cancelada';

export interface IEncomenda {
  id: string;
  restaurantId: string;
  /** REQ-11 — sequencial por restaurante. */
  number: number;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  /** Data e hora de retirada (ISO). */
  pickupAt: string;
  /** Mesmo formato de item do pedido (`orderItemSchema`), pra virar rascunho do PDV sem conversão. */
  items: IOrderItem[];
  notes?: string;
  status: EncomendaStatus;
  orderId?: string;
  orderNumber?: number;
  createdByOperatorId?: string;
  convertedAt?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}
