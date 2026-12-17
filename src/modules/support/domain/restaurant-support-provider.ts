/**
 * specs/0309 REQ-18/REQ-20 — quem faz o suporte de um restaurante. Interface própria do módulo `support`
 * (implementada em `resellers`, ligada no `main.ts`) para `support` não depender de `resellers` — mesmo padrão
 * de inversão do `IObligationPaymentObserver` (specs/0205).
 */
export type RestaurantSupportProvider =
  | { provider: 'platform' }
  | {
      provider: 'reseller';
      agreementId: string;
      since: Date;
      reseller: { name: string; whatsapp: string; email?: string; businessHours: string };
    };

export interface IRestaurantSupportProviderResolver {
  resolve(restaurantId: string): Promise<RestaurantSupportProvider>;
}
