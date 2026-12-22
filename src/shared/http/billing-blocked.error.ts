import { ForbiddenError } from 'restify-errors';
import { restaurantBlockReason } from '../../modules/billing/domain/billing';
import type { IRestaurantBilling } from '../../modules/restaurants/domain/entities/restaurant.entity';

/** specs/0042 REQ-7 — restaurante bloqueado por inadimplência. O handler de erro devolve `code: 'billing_blocked'`. */
export class BillingBlockedError extends ForbiddenError {
  constructor() {
    super('Acesso suspenso por pendência de pagamento');
    this.name = 'BillingBlockedError';
  }
}

/** specs/0362 REQ-6 — restaurante bloqueado à mão pela plataforma. O handler devolve `code: 'manual_blocked'`. */
export class ManualBlockedError extends ForbiddenError {
  constructor() {
    super('Acesso suspenso pela plataforma. Fale com o suporte.');
    this.name = 'ManualBlockedError';
  }
}

/** specs/0362 REQ-2/REQ-6 — lança o erro do motivo do bloqueio (manual tem prioridade). */
export function assertRestaurantNotBlocked(restaurant: { billing?: IRestaurantBilling; manualBlock?: unknown }): void {
  const reason = restaurantBlockReason(restaurant);
  if (reason === 'manual') throw new ManualBlockedError();
  if (reason === 'billing') throw new BillingBlockedError();
}
