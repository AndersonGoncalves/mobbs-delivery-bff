import { IOrder } from '../../orders/domain/entities/order.entity';
import { buildMessagePlaceholders, withScheduledLine } from './message-placeholders';
import { renderTemplate, resolveTemplate } from './whatsapp-message-helpers';

export interface NewOrderRestaurantMessageInput {
  /** já resolvido (`restaurant.newOrderRestaurantWhatsAppTemplate ?? DEFAULT_NEW_ORDER_RESTAURANT_TEMPLATE`). */
  template: string;
  order: IOrder;
  customerName: string;
  restaurantSlug: string;
  customerPhone?: string;
  pixCode?: string;
}

// specs/0062-confirmar-pedido-whatsapp-restaurante REQ-3 — grava de verdade no autocadastro
// (`RestaurantSignupController`), não só serve como fallback em memória aqui.
export const DEFAULT_NEW_ORDER_RESTAURANT_TEMPLATE = [
  '✅ *NOVO PEDIDO*',
  '',
  'Olá! Acabei de fazer um pedido no app e queria confirmar que chegou direitinho 🙂',
  '',
  '*Pedido #{numeroPedido}*',
  'Cliente: {nomeCliente}',
  '',
  '*Itens*',
  '{itens}',
  '',
  'Subtotal: {subtotal}',
  '{enderecoEntrega}',
  '*Total: {total}*',
  'Pagamento: {formaPagamento}',
  'Troco para: {trocoPara}',
  'Observação: {observacao}',
  '',
  'Acompanhar: {linkAcompanhamento}',
].join('\n');

/**
 * specs/0062-confirmar-pedido-whatsapp-restaurante REQ-2/REQ-5 — monta o texto que o cliente
 * revisa/envia pro WhatsApp do restaurante ao confirmar um pedido. Domain puro (sem I/O). Mesmo
 * vocabulário de placeholders (português) das demais mensagens, `specs/0069`.
 */
export function buildNewOrderRestaurantMessage(input: NewOrderRestaurantMessageInput): string {
  const { template, order, customerName, customerPhone, restaurantSlug, pixCode } = input;

  const resolved = resolveTemplate(template, DEFAULT_NEW_ORDER_RESTAURANT_TEMPLATE);
  const placeholders = buildMessagePlaceholders({ order, customerName, customerPhone, restaurantSlug, pixCode });
  const text = withScheduledLine(renderTemplate(resolved, placeholders), resolved, order);
  // Template salvo antes da linha de troco existir não tem {trocoPara}: o troco não pode sumir do pedido enviado.
  if (!order.cashChangeFor || resolved.includes('{trocoPara}')) return text;
  return `${text}\nTroco para: ${placeholders.trocoPara}`;
}
