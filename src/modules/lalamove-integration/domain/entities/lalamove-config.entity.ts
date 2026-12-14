import type { LalamoveEnvironment } from '../../infra/lalamove-client';

/**
 * specs/0307-integracao-lalamove REQ-1/REQ-13/REQ-14 — configuração da Lalamove de UM restaurante
 * (coleção própria, mesmo padrão de `IUberDeliveryConfig`). Diferente da Uber, o secret fica só
 * cifrado (`encryptField`) e nunca volta em resposta de API: `apiSecret` aqui já é o valor aberto,
 * decifrado pelo repositório só para uso interno (assinar chamadas e validar o webhook).
 */
export interface ILalamoveConfig {
  restaurantId: string;
  apiKey: string;
  apiSecret: string;
  environment: LalamoveEnvironment;
  pickup: { address: string; lat: number; lng: number };
  serviceType: string;
  city: string;
  /** `false` quando a cidade do restaurante não aparece em `GET /v3/cities` da conta (Q-1). */
  cityServed: boolean;
  /** `false` quando o `PATCH /v3/webhook` falhou — a tela mostra a URL para colar à mão. */
  webhookRegistered: boolean;
  createdAt: string;
  updatedAt: string;
}
