import { IFoodHttpError } from './ifood-http-error';
import { fetchWithTimeout } from '../../../shared/utils/fetch-with-timeout';

/**
 * specs/0090-integracao-ifood — cliente HTTP pra API de pedidos do iFood (`fetch` nativo, mesmo
 * padrão de `AsaasClient`: sem SDK de terceiro). Contrato (polling de eventos, acknowledgment,
 * detalhe do pedido, confirmar/solicitar cancelamento) documentado publicamente em
 * developer.ifood.com.br — `merchantId` identifica a loja em cada chamada (header
 * `x-polling-merchants` no polling; demais endpoints já incluem o id do pedido, que já carrega o
 * merchant por trás).
 *
 * `accessToken` é passado POR CHAMADA (não no construtor) — mesmo padrão de
 * `FacebookGraphClient.createMediaContainer`: uma única instância é compartilhada (injetada),
 * já que o token muda por restaurante/credencial, não por processo do BFF.
 */
/** specs/0090 T017 — motivo de cancelamento aceito pelo iFood (`cancelCodeId`/`description`). */
export interface IFoodCancellationReason {
  code: string;
  description: string;
}

export interface IFoodEvent {
  id: string;
  code: string;
  /** specs/0235 — código por extenso (`HANDSHAKE_DISPUTE`, `CANCELLED`...). */
  fullCode?: string;
  orderId: string;
  createdAt: string;
  /** specs/0235 — dados extras do evento (ex.: a negociação de cancelamento em `HANDSHAKE_DISPUTE`). */
  metadata?: Record<string, unknown>;
}

export interface IFoodOrderCustomer {
  name: string;
  phone?: { number: string } | string;
}

export interface IFoodOrderItem {
  id: string;
  name: string;
  quantity: number;
  // achado real (22/11/2026, pedido de teste gerado no Developer Portal) — a API real devolve
  // número direto (`"unitPrice": 5.0`), nunca `{ value: number }` (suposição errada original,
  // causava `Cast to Number failed for value "NaN"` ao mapear qualquer pedido real/de teste).
  unitPrice: number;
  totalPrice: number;
  observations?: string;
}

export interface IFoodOrderDelivery {
  /** specs/0235 — `IFOOD` (entregador do iFood) ou `MERCHANT` (o próprio restaurante). */
  deliveredBy?: string;
  deliveryAddress?: {
    formattedAddress?: string;
    streetName?: string;
    streetNumber?: string;
    neighborhood?: string;
  };
}

export interface IFoodOrderDetails {
  id: string;
  displayId: string;
  orderType: 'DELIVERY' | 'TAKEOUT' | 'INDOOR';
  customer: IFoodOrderCustomer;
  items: IFoodOrderItem[];
  // mesmo achado real acima — número direto, não `{ value: number }`.
  total: { orderAmount: number; deliveryFee?: number };
  delivery?: IFoodOrderDelivery;
  payments?: { methods: { value: { value: number } }[] };
}

export class IFoodClient {
  constructor(private readonly baseUrl: string) {}

  private async request<T>(
    accessToken: string,
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const response = await fetchWithTimeout(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (!response.ok) {
      const responseBody = await response.text().catch(() => '');
      throw new IFoodHttpError(`iFood API (${method} ${path}) respondeu ${response.status}: ${responseBody}`, response.status);
    }

    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** `GET /order/v1.0/events:polling` — fila de eventos pendentes da loja (REQ-2). */
  async getEvents(accessToken: string, merchantId: string): Promise<IFoodEvent[]> {
    const result = await this.request<IFoodEvent[] | null>(accessToken, 'GET', '/order/v1.0/events:polling', undefined, {
      'x-polling-merchants': merchantId,
    });
    return result ?? [];
  }

  /** `POST /order/v1.0/events/acknowledgment` — confirma o recebimento, evita reprocessar o
   * mesmo evento no próximo ciclo de polling (REQ-4). */
  async acknowledgeEvents(accessToken: string, eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;
    await this.request(accessToken, 'POST', '/order/v1.0/events/acknowledgment', eventIds.map((id) => ({ id })));
  }

  /** `GET /order/v1.0/orders/:id` — detalhe completo, buscado quando o evento é "pedido
   * colocado" (REQ-3). */
  async getOrderDetails(accessToken: string, orderId: string): Promise<IFoodOrderDetails> {
    return this.request<IFoodOrderDetails>(accessToken, 'GET', `/order/v1.0/orders/${orderId}`);
  }

  /** `POST /order/v1.0/orders/:id/confirm` — confirmação do operador propagada pro iFood (REQ-5). */
  async confirmOrder(accessToken: string, orderId: string): Promise<void> {
    await this.request(accessToken, 'POST', `/order/v1.0/orders/${orderId}/confirm`);
  }

  /** specs/0090 T017 — `GET /order/v1.0/orders/:id/cancellationReasons`: motivos de cancelamento
   * aceitos pelo iFood PARA ESTE pedido (a lista varia por pedido). */
  async getCancellationReasons(accessToken: string, orderId: string): Promise<IFoodCancellationReason[]> {
    const result = await this.request<{ cancelCodeId: string; description: string }[] | null>(
      accessToken,
      'GET',
      `/order/v1.0/orders/${orderId}/cancellationReasons`,
    );
    return (result ?? []).map((reason) => ({ code: reason.cancelCodeId, description: reason.description }));
  }

  /** `POST /order/v1.0/orders/:id/requestCancellation` — cancelamento do operador propagado pro
   * iFood, com motivo (REQ-6). specs/0090 T017 — o iFood exige `cancellationCode` (um dos códigos de
   * `getCancellationReasons`); sem ele responde 400 "cancellationCode is required". */
  async requestCancellation(accessToken: string, orderId: string, reason: string, cancellationCode: string): Promise<void> {
    await this.request(accessToken, 'POST', `/order/v1.0/orders/${orderId}/requestCancellation`, { reason, cancellationCode });
  }

  /** specs/0235 REQ-1 — `POST /order/v1.0/orders/:id/readyToPickup`: pedido pronto (retirada ou coleta). */
  async readyToPickup(accessToken: string, orderId: string): Promise<void> {
    await this.request(accessToken, 'POST', `/order/v1.0/orders/${orderId}/readyToPickup`);
  }

  /** specs/0235 REQ-1 — `POST /order/v1.0/orders/:id/dispatch`: saiu para entrega (entrega própria),
   * sempre depois de `readyToPickup`. */
  async dispatch(accessToken: string, orderId: string): Promise<void> {
    await this.request(accessToken, 'POST', `/order/v1.0/orders/${orderId}/dispatch`);
  }

  /** specs/0235 REQ-3 — `POST /order/v1.0/disputes/:id/accept`: aceita a negociação (cancelamento).
   * `reason` só quando o evento trouxe `acceptCancellationReasons` (e precisa ser um deles). */
  async acceptDispute(accessToken: string, disputeId: string, reason?: string): Promise<void> {
    await this.request(accessToken, 'POST', `/order/v1.0/disputes/${disputeId}/accept`, reason ? { reason } : undefined);
  }

  /** specs/0235 REQ-3 — `POST /order/v1.0/disputes/:id/reject`: recusa a negociação, com motivo. */
  async rejectDispute(accessToken: string, disputeId: string, reason: string): Promise<void> {
    await this.request(accessToken, 'POST', `/order/v1.0/disputes/${disputeId}/reject`, { reason });
  }
}
