import { fetchWithTimeout } from '../../../shared/utils/fetch-with-timeout';
import { buildLalamoveHeaders } from './lalamove-signer';

/**
 * specs/0307-integracao-lalamove — cliente HTTP da API v3 da Lalamove (`fetch` nativo, mesmo padrão
 * de `UberDirectClient`). As credenciais vão POR CHAMADA: uma instância serve todos os restaurantes.
 * O ambiente sai do prefixo da chave (REQ-14): `pk_test` → sandbox, `pk_prod` → produção.
 */
export type LalamoveEnvironment = 'sandbox' | 'production';

export const LALAMOVE_BASE_URLS: Record<LalamoveEnvironment, string> = {
  sandbox: 'https://rest.sandbox.lalamove.com',
  production: 'https://rest.lalamove.com',
};

/** `null` quando a chave não tem prefixo conhecido (o PUT da configuração recusa). */
export function lalamoveEnvironmentFromKey(apiKey: string): LalamoveEnvironment | null {
  if (apiKey.startsWith('pk_test')) return 'sandbox';
  if (apiKey.startsWith('pk_prod')) return 'production';
  return null;
}

export interface LalamoveCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface LalamoveService {
  key: string;
  description?: string;
}

export interface LalamoveCity {
  locode: string;
  name: string;
  services: LalamoveService[];
}

export interface LalamoveStopInput {
  coordinates: { lat: string; lng: string };
  address: string;
}

export interface LalamoveQuotation {
  quotationId: string;
  expiresAt: string;
  serviceType: string;
  stops: Array<{ stopId: string; address?: string }>;
  priceBreakdown: { total: string; currency: string };
  distance?: { value: string; unit: string };
}

export interface LalamovePlacedOrder {
  orderId: string;
  status: string;
  shareLink?: string;
  priceBreakdown?: { total: string; currency: string };
  driverId?: string;
}

export interface LalamoveDriver {
  driverId?: string;
  name?: string;
  phone?: string;
  plateNumber?: string;
}

/** Erro da Lalamove com HTTP e o id (`ERR_...`), para quem chama distinguir recusa de falha. */
export class LalamoveApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errorId?: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'LalamoveApiError';
  }
}

interface LalamoveErrorBody {
  errors?: Array<{ id?: string; message?: string; detail?: string }>;
  message?: string;
}

export class LalamoveClient {
  constructor(private readonly fetchImpl: typeof fetchWithTimeout = fetchWithTimeout) {}

  private async request<T>(credentials: LalamoveCredentials, method: string, path: string, payload?: unknown): Promise<T> {
    const environment = lalamoveEnvironmentFromKey(credentials.apiKey);
    if (!environment) throw new LalamoveApiError('Chave da Lalamove sem prefixo pk_test/pk_prod', 400, 'ERR_INVALID_KEY');
    const body = payload === undefined ? '' : JSON.stringify(payload);
    const headers = buildLalamoveHeaders({ key: credentials.apiKey, secret: credentials.apiSecret, method, path, body });
    const response = await this.fetchImpl(`${LALAMOVE_BASE_URLS[environment]}${path}`, {
      method,
      headers,
      ...(body ? { body } : {}),
    });

    if (!response.ok) {
      const errorBody = (await response.json().catch(() => ({}))) as LalamoveErrorBody;
      const first = errorBody.errors?.[0];
      const errorId = first?.id ?? errorBody.message;
      throw new LalamoveApiError(`Lalamove respondeu ${response.status} em ${method} ${path}`, response.status, errorId, first?.detail ?? first?.message);
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    return (JSON.parse(text) as { data: T }).data;
  }

  getCities(credentials: LalamoveCredentials): Promise<LalamoveCity[]> {
    return this.request<LalamoveCity[]>(credentials, 'GET', '/v3/cities');
  }

  createQuotation(credentials: LalamoveCredentials, input: { serviceType: string; stops: LalamoveStopInput[] }): Promise<LalamoveQuotation> {
    return this.request<LalamoveQuotation>(credentials, 'POST', '/v3/quotations', {
      data: { serviceType: input.serviceType, language: 'pt_BR', stops: input.stops },
    });
  }

  placeOrder(
    credentials: LalamoveCredentials,
    input: {
      quotationId: string;
      sender: { stopId: string; name: string; phone: string };
      recipient: { stopId: string; name: string; phone: string; remarks?: string };
      metadata?: Record<string, string>;
    },
  ): Promise<LalamovePlacedOrder> {
    return this.request<LalamovePlacedOrder>(credentials, 'POST', '/v3/orders', {
      data: {
        quotationId: input.quotationId,
        sender: input.sender,
        recipients: [input.recipient],
        isPODEnabled: false,
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
    });
  }

  getOrder(credentials: LalamoveCredentials, orderId: string): Promise<LalamovePlacedOrder> {
    return this.request<LalamovePlacedOrder>(credentials, 'GET', `/v3/orders/${encodeURIComponent(orderId)}`);
  }

  getDriver(credentials: LalamoveCredentials, orderId: string, driverId: string): Promise<LalamoveDriver> {
    return this.request<LalamoveDriver>(credentials, 'GET', `/v3/orders/${encodeURIComponent(orderId)}/drivers/${encodeURIComponent(driverId)}`);
  }

  async cancelOrder(credentials: LalamoveCredentials, orderId: string): Promise<void> {
    await this.request<void>(credentials, 'DELETE', `/v3/orders/${encodeURIComponent(orderId)}`);
  }

  async setWebhook(credentials: LalamoveCredentials, url: string): Promise<void> {
    await this.request<void>(credentials, 'PATCH', '/v3/webhook', { data: { url } });
  }
}
