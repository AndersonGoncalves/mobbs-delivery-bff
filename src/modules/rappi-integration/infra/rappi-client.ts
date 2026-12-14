import { fetchWithTimeout } from '../../../shared/utils/fetch-with-timeout';
import type { RappiOrderPayload } from '../domain/rappi-order-mapper';
import type { RappiRejectType } from '../domain/rappi-status-mapping';

/**
 * specs/0308-integracao-rappi — cliente HTTP da Rappi (`fetch` nativo, sem SDK). Usa a família
 * "antiga" `/api/v2/restaurants-integrations-public-api` para pedidos/lojas/webhooks e o login da
 * família nova para o token (plan.md "Resumo da API real"). Qual família vale no Brasil é a Q-2: os
 * caminhos ficam todos em `RAPPI_PATHS` para trocar num lugar só. Header de auth é
 * `x-authorization: Bearer <token>` (não `Authorization`).
 */
const LEGACY_PREFIX = '/api/v2/restaurants-integrations-public-api';

export const RAPPI_PATHS = {
  token: '/restaurants/auth/v1/token/login/integrations/',
  stores: `${LEGACY_PREFIX}/stores-pa`,
  newOrders: `${LEGACY_PREFIX}/orders`,
  sentOrders: `${LEGACY_PREFIX}/orders/status/sent`,
  take: (orderId: string, cookingTime?: number) => `${LEGACY_PREFIX}/orders/${encodeURIComponent(orderId)}/take${cookingTime ? `/${cookingTime}` : ''}`,
  reject: (orderId: string) => `${LEGACY_PREFIX}/orders/${encodeURIComponent(orderId)}/reject`,
  readyForPickup: (orderId: string) => `${LEGACY_PREFIX}/orders/${encodeURIComponent(orderId)}/ready-for-pickup`,
  events: (orderId: string) => `${LEGACY_PREFIX}/orders/${encodeURIComponent(orderId)}/events`,
  webhook: `${LEGACY_PREFIX}/webhook`,
  addStores: (event: string) => `${LEGACY_PREFIX}/webhook/${encodeURIComponent(event)}/add-stores`,
  removeStores: (event: string) => `${LEGACY_PREFIX}/webhook/${encodeURIComponent(event)}/remove-stores`,
};

/** Eventos de webhook que a integração cadastra (REQ-4/REQ-9/REQ-10). */
export const RAPPI_WEBHOOK_EVENTS = ['NEW_ORDER', 'ORDER_EVENT_CANCEL', 'ORDER_OTHER_EVENT', 'PING'] as const;

export class RappiApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
    message = `Rappi respondeu HTTP ${status}: ${detail}`,
  ) {
    super(message);
    this.name = 'RappiApiError';
  }
}

/** `401` — token vencido/recusado: o `RappiAuthService` renova e tenta de novo uma vez. */
export class RappiAuthError extends RappiApiError {}

/** `400` — transição inválida (ex.: pedido já aceito/expirado): não repetir. */
export class RappiInvalidTransitionError extends RappiApiError {}

export interface RappiStore {
  integrationId?: string;
  rappiId?: string;
  name?: string;
}

export interface RappiOrderEvent {
  event?: string;
  event_time?: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class RappiClient {
  constructor(
    private readonly legacyBaseUrl: string,
    private readonly apiBaseUrl: string,
    private readonly fetchImpl: FetchLike = fetchWithTimeout,
  ) {}

  /** Login M2M da integradora. `expires_in` em segundos (Q-3: 1 dia no exemplo, "uma semana" no texto). */
  async login(clientId: string, clientSecret: string): Promise<{ accessToken: string; expiresIn: number }> {
    const response = await this.fetchImpl(`${this.apiBaseUrl}${RAPPI_PATHS.token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }),
    });
    const body = await this.parse<{ access_token?: string; expires_in?: number }>(response, 'POST token');
    if (!body?.access_token) throw new RappiApiError(response.status, 'resposta sem access_token');
    return { accessToken: body.access_token, expiresIn: Number(body.expires_in) || 86_400 };
  }

  async listStores(token: string): Promise<RappiStore[]> {
    const body = await this.request<unknown>(token, 'GET', RAPPI_PATHS.stores);
    const list = Array.isArray(body) ? body : [];
    return list.map((store: Record<string, unknown>) => ({
      integrationId: store.integrationId !== undefined ? String(store.integrationId) : undefined,
      rappiId: store.rappiId !== undefined ? String(store.rappiId) : undefined,
      name: typeof store.name === 'string' ? store.name : undefined,
    }));
  }

  async getNewOrders(token: string): Promise<RappiOrderPayload[]> {
    const body = await this.request<unknown>(token, 'GET', RAPPI_PATHS.newOrders);
    return Array.isArray(body) ? (body as RappiOrderPayload[]) : [];
  }

  async getSentOrders(token: string): Promise<RappiOrderPayload[]> {
    const body = await this.request<unknown>(token, 'GET', RAPPI_PATHS.sentOrders);
    return Array.isArray(body) ? (body as RappiOrderPayload[]) : [];
  }

  async takeOrder(token: string, orderId: string, cookingTime?: number): Promise<void> {
    await this.request(token, 'PUT', RAPPI_PATHS.take(orderId, cookingTime));
  }

  async rejectOrder(token: string, orderId: string, cancelType: RappiRejectType, reason: string): Promise<void> {
    await this.request(token, 'PUT', RAPPI_PATHS.reject(orderId), { reason, cancel_type: cancelType });
  }

  async readyForPickup(token: string, orderId: string): Promise<void> {
    await this.request(token, 'POST', RAPPI_PATHS.readyForPickup(orderId));
  }

  async getOrderEvents(token: string, orderId: string): Promise<RappiOrderEvent[]> {
    const body = await this.request<unknown>(token, 'GET', RAPPI_PATHS.events(orderId));
    return Array.isArray(body) ? (body as RappiOrderEvent[]) : [];
  }

  /** Cadastro do webhook de um evento; devolve o `secret` (vai em `RAPPI_WEBHOOK_SECRET`). */
  async createWebhook(token: string, event: string, url: string, storeIds: string[]): Promise<{ secret?: string }> {
    const body = await this.request<Record<string, unknown>>(token, 'POST', RAPPI_PATHS.webhook, { event, data: { url, stores: storeIds } });
    const secret = body?.secret ?? (body?.data as Record<string, unknown> | undefined)?.secret;
    return { secret: typeof secret === 'string' ? secret : undefined };
  }

  async addStoresToWebhook(token: string, event: string, storeIds: string[]): Promise<void> {
    await this.request(token, 'PUT', RAPPI_PATHS.addStores(event), { stores: storeIds });
  }

  async removeStoresFromWebhook(token: string, event: string, storeIds: string[]): Promise<void> {
    await this.request(token, 'DELETE', RAPPI_PATHS.removeStores(event), { stores: storeIds });
  }

  private async request<T>(token: string, method: string, path: string, payload?: unknown): Promise<T | undefined> {
    const response = await this.fetchImpl(`${this.legacyBaseUrl}${path}`, {
      method,
      headers: {
        'x-authorization': `Bearer ${token}`,
        ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    });
    return this.parse<T>(response, `${method} ${path}`);
  }

  private async parse<T>(response: Response, label: string): Promise<T | undefined> {
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      const message = `Rappi (${label}) respondeu HTTP ${response.status}: ${text.slice(0, 300)}`;
      if (response.status === 401) throw new RappiAuthError(response.status, text, message);
      if (response.status === 400) throw new RappiInvalidTransitionError(response.status, text, message);
      throw new RappiApiError(response.status, text, message);
    }
    if (!text) return undefined;
    try {
      return JSON.parse(text) as T;
    } catch {
      return undefined;
    }
  }
}
