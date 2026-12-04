import { BRASILIA_TIME_ZONE } from '../../../shared/utils/brasilia-date-time';
import { IOrder } from '../../orders/domain/entities/order.entity';
import { buildPaymentBlock, buildRepeatOrderLink, buildTrackingLink, formatCurrency, paymentMethodLabel, renderItem } from './whatsapp-message-helpers';

const ORDER_TYPE_LABELS: Record<IOrder['orderType'], string> = {
  delivery: 'Entrega',
  pickup: 'Retirada',
  table: 'Mesa/Balcão',
};

export interface MessagePlaceholdersInput {
  order: IOrder;
  customerName: string;
  customerPhone?: string;
  restaurantSlug: string;
  /** copia-e-cola Pix do pedido (`buildOrderPixCode`). */
  pixCode?: string;
  /** só o recibo conhece a operadora do cartão (`Order` não guarda). */
  cardBrand?: string;
  /** motivo informado ao cancelar (`specs/0071`); ausente = `{motivoCancelamento}` vazio. */
  cancellationReason?: string;
  /** `specs/0073` — só o recibo manda o código Pix em mensagem separada. */
  pixCodeSentSeparately?: boolean;
}

/**
 * specs/0069 — vocabulário ÚNICO (em português) de placeholders de TODAS as mensagens de
 * WhatsApp editáveis na retaguarda (recibo, aviso ao restaurante, pedido confirmado, Pix
 * confirmado). Valor vazio = a linha do template que só tem esse placeholder é omitida
 * (`renderTemplate`), então `{desconto}`/`{previsaoEntrega}` podem ficar em linhas opcionais.
 */
export function buildMessagePlaceholders(input: MessagePlaceholdersInput): Record<string, string> {
  const { order, customerName, customerPhone, restaurantSlug, pixCode, cardBrand, cancellationReason, pixCodeSentSeparately } = input;

  const enderecoEntrega =
    order.orderType === 'delivery'
      ? `Endereço: ${order.deliveryAddress ?? 'não informado'}\nTaxa de entrega: ${formatCurrency(order.deliveryFee)}`
      : order.orderType === 'table' ? 'Mesa/Balcão.' : 'Retirada no local.';

  return {
    numeroPedido: String(order.orderNumber),
    nomeCliente: customerName,
    telefoneCliente: customerPhone ?? '',
    itens: order.items.map(renderItem).join('\n'),
    subtotal: formatCurrency(order.subtotal),
    enderecoEntrega,
    taxaEntrega: formatCurrency(order.deliveryFee),
    previsaoEntrega: order.estimatedDeliveryAt ? new Date(order.estimatedDeliveryAt).toLocaleString('pt-BR', { timeZone: BRASILIA_TIME_ZONE }) : '',
    desconto: order.discount > 0 ? `-${formatCurrency(order.discount)}` : '',
    total: formatCurrency(order.total),
    tipoPedido: ORDER_TYPE_LABELS[order.orderType],
    formaPagamento: paymentMethodLabel(order.paymentMethod),
    pagamento: buildPaymentBlock({ order, cardBrand, pixCode, pixCodeSentSeparately }),
    pixCopiaECola: pixCode ?? '',
    linkAcompanhamento: buildTrackingLink(restaurantSlug, order.trackingToken),
    // Pedido explícito do usuário (follow-up) — link de "repetir pedido" no recibo.
    linkRepetirPedido: buildRepeatOrderLink(restaurantSlug, order.trackingToken),
    motivoCancelamento: cancellationReason ?? '',
    // specs/0089-observacao-pedido-whatsapp-historico — observação livre do cliente no checkout
    // (`Order.notes`, distinto de `OrderItem.notes` por item); ausente = linha some sozinha.
    observacao: order.notes ?? '',
    // specs/0080-troco-pagamento-dinheiro-checkout REQ-3 — só existe com pagamento em dinheiro
    // e valor informado; ausente = linha some sozinha (mesmo mecanismo de `{observacao}`).
    trocoPara: order.cashChangeFor ? formatCurrency(order.cashChangeFor) : '',
  };
}
