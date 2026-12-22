import { OrderModel } from '../../../orders/infra/models/order.mongoose.model';
import { CustomerModel } from '../models/customer.mongoose.model';

/**
 * specs/0361 REQ-13 — cliente avulso (`totem_…`: totem, PDV, iFood, 99Food, Keeta, Rappi) criado
 * antes de `createStandalone` gravar a loja: `createdByRestaurantId` = loja do PRIMEIRO pedido dele
 * (o avulso nasce junto com o pedido da loja que o atendeu). Sem isso, essas lojas deixariam de ver
 * o nome dos próprios clientes de balcão/marketplace, já que esses pedidos não liberam dados
 * (`isOrderPlacedByCustomer`). Idempotente: só mexe em quem ainda não tem o campo. Devolve quantos
 * cadastros foram preenchidos.
 */
export async function backfillStandaloneCustomerCreator(): Promise<number> {
  const pending = await CustomerModel.find(
    { _id: { $regex: /^totem_/ }, createdByRestaurantId: { $exists: false } },
    { _id: 1 },
  ).lean<Array<{ _id: string }>>();
  if (pending.length === 0) return 0;

  const firstOrders = await OrderModel.aggregate<{ _id: string; restaurantId: string }>([
    { $match: { customerId: { $in: pending.map((customer) => customer._id) } } },
    { $sort: { createdAt: 1 } },
    { $group: { _id: '$customerId', restaurantId: { $first: '$restaurantId' } } },
  ]);
  if (firstOrders.length === 0) return 0;

  const result = await CustomerModel.bulkWrite(
    firstOrders.map((first) => ({
      updateOne: {
        filter: { _id: first._id, createdByRestaurantId: { $exists: false } },
        update: { $set: { createdByRestaurantId: first.restaurantId } },
      },
    })),
  );
  return result.modifiedCount;
}
