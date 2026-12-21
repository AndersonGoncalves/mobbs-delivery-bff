import { IOrderItem } from '../../../orders/domain/entities/order.entity';
import { EncomendaStatus, IEncomenda } from '../entities/encomenda.entity';

export interface EncomendaInput {
  customerId?: string;
  customerName: string;
  customerPhone: string;
  pickupAt: string;
  items: IOrderItem[];
  notes?: string;
}

export interface IEncomendaRepository {
  /** REQ-4 — ordenada pela retirada mais próxima; sem `status`, todas. */
  listByRestaurant(restaurantId: string, status?: EncomendaStatus): Promise<IEncomenda[]>;
  findById(id: string): Promise<IEncomenda | null>;
  /** specs/0351 REQ-2 — encomendas que viraram estes pedidos (Movimentos do Dia). */
  findByOrderIds(restaurantId: string, orderIds: string[]): Promise<IEncomenda[]>;
  create(restaurantId: string, input: EncomendaInput, operatorId?: string): Promise<IEncomenda>;
  /** REQ-6 — só altera se ainda estiver pendente; `null` quando não estava. */
  updatePending(id: string, input: EncomendaInput): Promise<IEncomenda | null>;
  /** REQ-6 — pendente → cancelada; `null` quando não estava pendente. */
  cancelPending(id: string): Promise<IEncomenda | null>;
  /** REQ-8 — pendente → convertida com o pedido gerado; repetir com o mesmo pedido não muda nada. */
  markConverted(restaurantId: string, id: string, order: { orderId: string; orderNumber: number }): Promise<void>;
}
