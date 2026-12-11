import { IOrder } from '../../orders/domain/entities/order.entity';
import { buildMessagePlaceholders } from './message-placeholders';
import { renderTemplate, resolveTemplate } from './whatsapp-message-helpers';

// specs/0288-whatsapp-pedir-comprovante-pix REQ-2 — texto padrão quando o restaurante não
// configurou um template próprio.
export const DEFAULT_PIX_PROOF_REQUEST_TEMPLATE =
  '⚠️ Após pagar, envie o comprovante do Pix aqui nesta conversa. Seu pedido só será liberado depois da conferência do pagamento.';

/** specs/0288 REQ-1 — mensagem pedindo o comprovante, enviada depois do copia e cola do Pix pela
 * chave manual (o Pix do provedor confirma sozinho e não precisa de comprovante). */
export function buildPixProofRequestMessage(input: {
  template?: string;
  order: IOrder;
  customerName: string;
  customerPhone?: string;
  restaurantSlug: string;
}): string {
  const { template, order, customerName, customerPhone, restaurantSlug } = input;
  return renderTemplate(
    resolveTemplate(template, DEFAULT_PIX_PROOF_REQUEST_TEMPLATE),
    buildMessagePlaceholders({ order, customerName, customerPhone, restaurantSlug }),
  );
}
