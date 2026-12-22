import { OrderModel } from '../../../orders/infra/models/order.mongoose.model';
import type { ISubscriptionObligationRepository } from '../../../platform-billing/domain/repositories/subscription-obligation.repository.interface';
import type { IRestaurantOperatorRepository } from '../../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import type { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import type { IReferredRestaurantActivitySource, ReferredRestaurantActivity } from '../../domain/services/referral-qualification.service';
import { REFERRAL_COUNTABLE_ORDER_FILTER } from '../../domain/referral-countable-order';

/** Pedidos entregues da loja, feitos pelo próprio cliente logado (`REFERRAL_COUNTABLE_ORDER_FILTER`), cujo cliente não
 * é quem indicou (contagem e clientes diferentes). */
export type DeliveredOrdersCounter = (restaurantId: string, excludedCustomerId: string) => Promise<{ orders: number; customers: number }>;

export const countDeliveredOrdersFromOtherCustomers: DeliveredOrdersCounter = async (restaurantId, excludedCustomerId) => {
  const [result] = await OrderModel.aggregate<{ orders: number; customers: number }>([
    { $match: { restaurantId, status: 'entregue', customerId: { $ne: excludedCustomerId }, ...REFERRAL_COUNTABLE_ORDER_FILTER } },
    { $group: { _id: null, orders: { $sum: 1 }, customers: { $addToSet: '$customerId' } } },
    { $project: { _id: 0, orders: 1, customers: { $size: '$customers' } } },
  ]);
  return result ?? { orders: 0, customers: 0 };
};

/**
 * specs/0361 REQ-17 — implementação da porta de `ReferralQualificationService` com os repositórios dos módulos donos
 * dos dados (loja, cobrança da plataforma, operadores, pedidos). Só leitura.
 */
export class ReferredRestaurantActivitySource implements IReferredRestaurantActivitySource {
  constructor(
    private readonly restaurantRepository: Pick<IRestaurantRepository, 'findById'>,
    private readonly obligationRepository: Pick<ISubscriptionObligationRepository, 'findByRestaurantId'>,
    private readonly operatorRepository: Pick<IRestaurantOperatorRepository, 'listByRestaurant'>,
    private readonly countDeliveredOrders: DeliveredOrdersCounter = countDeliveredOrdersFromOtherCustomers,
  ) {}

  async get(restaurantId: string, referrerCustomerId: string): Promise<ReferredRestaurantActivity> {
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    if (!restaurant) {
      return { exists: false, active: false, firstPaidFeeAt: null, deliveredOrders: 0, distinctCustomers: 0, contact: { emails: [] } };
    }
    const [obligations, operators, delivered] = await Promise.all([
      this.obligationRepository.findByRestaurantId(restaurantId),
      this.operatorRepository.listByRestaurant(restaurantId),
      this.countDeliveredOrders(restaurantId, referrerCustomerId),
    ]);
    // Mensalidade ou anuidade de verdade (valor > 0). A cobrança da diferença de um estorno não conta.
    const paidDates = obligations
      .filter((obligation) => obligation.status === 'paid' && obligation.amountCents > 0 && obligation.kind !== 'refund-difference')
      .map((obligation) => obligation.paidAt ?? obligation.updatedAt)
      .sort((a, b) => a.getTime() - b.getTime());
    return {
      exists: true,
      active: !restaurant.manualBlock && restaurant.billing?.status !== 'blocked',
      firstPaidFeeAt: paidDates[0] ?? null,
      deliveredOrders: delivered.orders,
      distinctCustomers: delivered.customers,
      contact: {
        phone: restaurant.phone,
        emails: operators.filter((operator) => operator.role === 'dono').map((operator) => operator.email),
      },
    };
  }
}
