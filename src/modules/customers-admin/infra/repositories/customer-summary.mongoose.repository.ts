import type { PipelineStage } from 'mongoose';

import { OrderModel } from '../../../orders/infra/models/order.mongoose.model';
import { CustomerModel } from '../../../customers/infra/models/customer.mongoose.model';
import { PaymentMethod } from '../../../orders/domain/entities/order.entity';
import { ICustomerSummary } from '../../domain/entities/customer-summary.entity';
import { ICustomerSummaryRepository } from '../../domain/repositories/customer-summary.repository.interface';
import { LINKED_CUSTOMER_FALLBACK_NAME } from '../../../customers/domain/customer-restaurant-link';

interface CustomerSummaryAggregationResult {
  /** QA B16 — cadastro com o pedido mais recente do grupo (mesmo telefone). */
  customerId: string;
  customerIds: string[];
  totalOrders: number;
  totalSpent: number;
  lastOrderAt: Date;
  customer: { name: string; phone?: string; allowedPaymentMethods?: PaymentMethod[] };
  /** specs/0361 REQ-13 — nome que a loja vê (ver `displayNameExpression`). */
  displayName: string;
}

interface StandaloneCustomerDocument {
  _id: string;
  name: string;
  phone?: string;
  allowedPaymentMethods?: PaymentMethod[];
  createdByRestaurantId?: string;
  linkedRestaurantNames?: Record<string, string>;
}

/**
 * specs/0361 REQ-13 — cliente sem pedido aqui que a loja só VINCULOU (não criou): a lista mostra o
 * nome que a própria loja digitou, nunca o do cadastro (do app ou de outra loja). Quem tem pedido
 * aqui vem da parte de pedidos, com o nome do cadastro.
 */
function standaloneDisplayName(customer: StandaloneCustomerDocument, restaurantId: string): string {
  if (customer.createdByRestaurantId === restaurantId) return customer.name;
  return customer.linkedRestaurantNames?.[restaurantId] || LINKED_CUSTOMER_FALLBACK_NAME;
}

/**
 * specs/0361 REQ-13 — nome que a loja vê, dentro da agregação: o do cadastro quando o cliente fez
 * pedido aqui pelo app (`customerPlaced`), quando a loja criou o cadastro ou é o cliente de balcão
 * dela; senão, o nome que a loja digitou (ou "Cliente vinculado"). Venda lançada pela loja (PDV,
 * mesa) ou vinda de marketplace com o telefone de um cadastro de outra loja não libera o nome real.
 */
function displayNameExpression(customerPath: string, restaurantId: string, customerPlaced: unknown) {
  return {
    $cond: [
      {
        $or: [
          { $eq: [customerPlaced, 1] },
          { $eq: [`${customerPath}createdByRestaurantId`, restaurantId] },
          { $eq: [`${customerPath}_id`, `table-customer-${restaurantId}`] },
        ],
      },
      `${customerPath}name`,
      { $ifNull: [{ $getField: { field: { $literal: restaurantId }, input: `${customerPath}linkedRestaurantNames` } }, LINKED_CUSTOMER_FALLBACK_NAME] },
    ],
  };
}

/** specs/0361 REQ-13 — 1 no grupo de pedidos se algum foi feito pelo próprio cliente (sem `source`, sem
 * `operatorId` e fora de mesa), mesma regra de `isOrderPlacedByCustomer`. */
export const CUSTOMER_PLACED_ORDER = {
  $max: {
    $cond: [
      {
        $and: [
          { $eq: [{ $ifNull: ['$source', null] }, null] },
          { $eq: [{ $ifNull: ['$operatorId', null] }, null] },
          { $ne: ['$orderType', 'table'] },
        ],
      },
      1,
      0,
    ],
  },
};

interface CustomerSummaryPageItem {
  customerId: string;
  customerIds: string[];
  name: string;
  phone?: string;
  totalOrders: number;
  totalSpent: number;
  lastOrderAt: Date | null;
  allowedPaymentMethods?: PaymentMethod[];
}

interface CustomerSummaryFacetResult {
  items: CustomerSummaryPageItem[];
  totalCount: Array<{ count: number }>;
}

// Escapa caracteres especiais de regex antes de usar `search` num `$regex` — sem isso, um cliente
// buscando por um telefone com parênteses/`+` (ex.: "(11) 99999-0000") quebraria o pipeline ou
// casaria de forma inesperada.
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * specs/0016 REQ-5 (QA B16, 04/12/2026) — o mesmo telefone em vários cadastros (convidado pedindo em outro navegador
 * vira outro `Customer`) aparece numa linha só: totais somados, último pedido mais recente, nome/id do cadastro com
 * o pedido mais recente. Sem telefone, cada cadastro continua sozinho. Cashback e fidelidade seguem por cadastro.
 */
function phoneGroupKey(phonePath: string, idPath: string) {
  const trimmedPhone = { $trim: { input: { $ifNull: [phonePath, ''] } } };
  return { $cond: [{ $gt: [{ $strLenCP: trimmedPhone }, 0] }, { $concat: ['tel:', trimmedPhone] }, { $concat: ['id:', idPath] }] };
}

function mergedCustomerIds(customerIds: string[] | undefined): string[] | undefined {
  return customerIds && customerIds.length > 1 ? customerIds : undefined;
}

// specs/0016 REQ-1 (QA B11) — pedido cancelado não conta nos totais do cliente; com período, só
// conta o pedido feito dentro dele. Fica dentro do `$sum` (não no `$match`) pra um cliente sem
// nenhum pedido que conte continuar na lista, com totais zerados.
function countsTowardTotals(fromDate?: Date, toDate?: Date) {
  const notCancelled = { $ne: ['$status', 'cancelado'] };
  if (!fromDate && !toDate) return notCancelled;
  return {
    $and: [
      notCancelled,
      { $gte: ['$createdAt', fromDate ?? new Date(0)] },
      { $lte: ['$createdAt', toDate ?? new Date('9999-12-31')] },
    ],
  };
}

/**
 * specs/0016-clientes-retaguarda REQ-1/REQ-2/REQ-4 — agrega direto na coleção `order` (mesma
 * mecânica de `OrderMongooseRepository.getSalesSummary`, `docs/architecture/patterns.md` §16.6.1
 * "sem transações/agregação" não se aplica aqui: agregação de leitura, não transação), com
 * `$lookup` na coleção `customer` (`_id` = UID do Firebase, mesma chave de `Order.customerId`)
 * pra trazer `name`/`phone` num único round-trip ao banco.
 *
 * (achado real, pedido explícito do usuário) — união com clientes cadastrados manualmente pela
 * retaguarda (`createdByRestaurantId`, "NOVO" em Clientes) que ainda não fizeram pedido nenhum;
 * sem isso a lista continuaria 100% derivada de `order`, e um cliente recém-cadastrado nunca
 * apareceria até o primeiro pedido.
 */
export class CustomerSummaryMongooseRepository implements ICustomerSummaryRepository {
  async listByRestaurant(restaurantId: string, search?: string, fromDate?: Date, toDate?: Date): Promise<ICustomerSummary[]> {
    // Pedido explícito do usuário (follow-up) — `$match` continua sobre TODO o histórico (decide
    // quem aparece na lista); o período só entra como condição dentro do `$sum` condicional, pra
    // um cliente sem pedido no período ficar com os totais zerados em vez de sumir da lista.
    const isCounted = countsTowardTotals(fromDate, toDate);

    const pipeline: PipelineStage[] = [
      { $match: { restaurantId } },
      {
        $group: {
          _id: '$customerId',
          totalOrders: { $sum: { $cond: [isCounted, 1, 0] } },
          totalSpent: { $sum: { $cond: [isCounted, '$total', 0] } },
          lastOrderAt: { $max: '$createdAt' },
          customerPlaced: CUSTOMER_PLACED_ORDER,
        },
      },
      { $lookup: { from: 'customer', localField: '_id', foreignField: '_id', as: 'customer' } },
      { $unwind: '$customer' },
      // QA B16 — uma linha por telefone (ver `phoneGroupKey`).
      { $sort: { lastOrderAt: -1 } },
      {
        $group: {
          _id: phoneGroupKey('$customer.phone', '$_id'),
          customerId: { $first: '$_id' },
          customerIds: { $push: '$_id' },
          customer: { $first: '$customer' },
          customerPlaced: { $max: '$customerPlaced' },
          totalOrders: { $sum: '$totalOrders' },
          totalSpent: { $sum: '$totalSpent' },
          lastOrderAt: { $max: '$lastOrderAt' },
        },
      },
      // specs/0361 REQ-13 — nome que a loja vê; a busca por nome usa este, não o do cadastro.
      { $addFields: { displayName: displayNameExpression('$customer.', restaurantId, '$customerPlaced') } },
    ];

    // REQ-2 — nome ou telefone, parcial, case-insensitive; roda no próprio Mongo (não no
    // cliente), mesmo espírito de `$match`/regex já usado no resto do BFF pra filtro escopado.
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      pipeline.push({ $match: { $or: [{ displayName: regex }, { 'customer.phone': regex }] } });
    }

    // REQ-4 — decrescente por padrão; reordenar por último pedido é feito na apresentação (web).
    pipeline.push({ $sort: { totalSpent: -1 } });

    const results = await OrderModel.aggregate<CustomerSummaryAggregationResult>(pipeline);

    const fromOrders = results.map((result) => ({
      customerId: result.customerId,
      mergedCustomerIds: mergedCustomerIds(result.customerIds),
      name: result.displayName,
      phone: result.customer.phone,
      totalOrders: result.totalOrders,
      totalSpent: result.totalSpent,
      lastOrderAt: result.lastOrderAt?.toISOString(),
      // specs/0171-meios-pagamento-por-cliente — `$lookup` acima já traz o documento completo do
      // `Customer` (sem `$project` próprio), então `allowedPaymentMethods` já está disponível aqui.
      allowedPaymentMethods: result.customer.allowedPaymentMethods,
    }));

    // (achado real, pedido explícito do usuário) — "NOVO" em Clientes cadastra um `Customer`
    // ANTES de qualquer pedido; sem isso, ele nunca apareceria aqui (lista inteira é derivada de
    // `order`). `createdByRestaurantId` escopa a visibilidade a só este restaurante — nunca
    // vaza um cadastro manual de outro restaurante. Um cliente já coberto por `fromOrders`
    // (já fez pedido aqui) não entra de novo com totais zerados.
    const alreadyListed = new Set(results.flatMap((result) => result.customerIds));
    // specs/0229 REQ-6 — criado por este restaurante OU só vinculado a ele.
    const standaloneQuery: Record<string, unknown> = {
      $and: [{ $or: [{ createdByRestaurantId: restaurantId }, { linkedRestaurantIds: restaurantId }] }],
      _id: { $nin: [...alreadyListed] },
    };
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      // specs/0361 REQ-13 — o nome procurado é o que a loja vê: o do cadastro só no que ela criou;
      // no só vinculado, o nome que ela digitou (senão a busca confirmava o nome real de terceiros).
      (standaloneQuery.$and as unknown[]).push({
        $or: [{ createdByRestaurantId: restaurantId, name: regex }, { [`linkedRestaurantNames.${restaurantId}`]: regex }, { phone: regex }],
      });
    }
    const standaloneCustomers = await CustomerModel.find(standaloneQuery).lean<StandaloneCustomerDocument[]>();
    // QA B16 — cadastro manual com o telefone de um cliente que já pediu entra na linha dele, não numa linha nova.
    const rowByPhone = new Map(fromOrders.filter((entry) => entry.phone?.trim()).map((entry) => [entry.phone!.trim(), entry]));
    const fromStandalone = standaloneCustomers.filter((customer) => {
      const row = customer.phone?.trim() ? rowByPhone.get(customer.phone.trim()) : undefined;
      if (!row) return true;
      row.mergedCustomerIds = [...(row.mergedCustomerIds ?? [row.customerId]), customer._id];
      return false;
    }).map((customer) => ({
      customerId: customer._id,
      name: standaloneDisplayName(customer, restaurantId),
      phone: customer.phone,
      totalOrders: 0,
      totalSpent: 0,
      lastOrderAt: undefined,
      allowedPaymentMethods: customer.allowedPaymentMethods,
    }));

    return [...fromOrders, ...fromStandalone].sort((a, b) => b.totalSpent - a.totalSpent);
  }

  // Achado de auditoria pré-produção (31/10/2026) — "customers-summary sem paginação, agrega o
  // histórico inteiro": método NOVO, separado de `listByRestaurant` acima de propósito (que
  // continua intacto, sem paginar). Combina as duas fontes (pedidos + cadastro manual) num só
  // pipeline via `$unionWith` — diferente de `listByRestaurant`, que busca as duas separado e
  // junta em memória — porque aqui o `$skip`/`$limit` precisa valer sobre o resultado JÁ
  // combinado e ordenado (senão a página 1 nunca veria um cliente cadastrado manualmente, que
  // só apareceria depois de paginar todos os clientes com pedido). O `$group` final por
  // `customerId` dedup a união sozinho (`$max` nos totais, `$first` no resto) — substitui o
  // `alreadyListed`/`$nin` de `listByRestaurant` sem precisar replicá-lo.
  async listByRestaurantPage(
    restaurantId: string,
    pagination: { skip: number; limit: number },
    search?: string,
    fromDate?: Date,
    toDate?: Date,
  ): Promise<{ items: ICustomerSummary[]; total: number }> {
    const isCounted = countsTowardTotals(fromDate, toDate);

    const pipeline: PipelineStage[] = [
      { $match: { restaurantId } },
      {
        $group: {
          _id: '$customerId',
          totalOrders: { $sum: { $cond: [isCounted, 1, 0] } },
          totalSpent: { $sum: { $cond: [isCounted, '$total', 0] } },
          lastOrderAt: { $max: '$createdAt' },
          customerPlaced: CUSTOMER_PLACED_ORDER,
        },
      },
      { $lookup: { from: 'customer', localField: '_id', foreignField: '_id', as: 'customer' } },
      { $unwind: '$customer' },
      {
        $project: {
          _id: 0,
          customerId: '$_id',
          // specs/0361 REQ-13 — venda lançada pela loja/marketplace não libera o nome do cadastro.
          name: displayNameExpression('$customer.', restaurantId, '$customerPlaced'),
          phone: '$customer.phone',
          totalOrders: 1,
          totalSpent: 1,
          lastOrderAt: 1,
          allowedPaymentMethods: '$customer.allowedPaymentMethods',
        },
      },
      {
        // (achado real, pedido explícito do usuário) — mesmo papel do `fromStandalone` de
        // `listByRestaurant`: cliente cadastrado manualmente ("NOVO" em Clientes) ANTES de
        // qualquer pedido. `totalOrders`/`totalSpent` zerados, `lastOrderAt` nulo.
        $unionWith: {
          coll: 'customer',
          pipeline: [
            // specs/0229 REQ-6 — criado por este restaurante OU só vinculado a ele.
            { $match: { $or: [{ createdByRestaurantId: restaurantId }, { linkedRestaurantIds: restaurantId }] } },
            {
              $project: {
                _id: 0,
                customerId: '$_id',
                // specs/0361 REQ-13 — só vinculado: o nome que a loja digitou.
                name: displayNameExpression('$', restaurantId, 0),
                phone: 1,
                totalOrders: { $literal: 0 },
                totalSpent: { $literal: 0 },
                lastOrderAt: { $literal: null },
                allowedPaymentMethods: 1,
              },
            },
          ],
        },
      },
      {
        $group: {
          _id: '$customerId',
          name: { $first: '$name' },
          phone: { $first: '$phone' },
          totalOrders: { $max: '$totalOrders' },
          totalSpent: { $max: '$totalSpent' },
          lastOrderAt: { $max: '$lastOrderAt' },
          allowedPaymentMethods: { $first: '$allowedPaymentMethods' },
        },
      },
      // Achado real (02/11/2026) — o `$group` acima só deixa o valor de `customerId` disponível
      // como `_id` (convenção do Mongo); sem reprojetar de volta, `item.customerId` no map abaixo
      // vinha `undefined` pra TODA linha, e o DataGrid da retaguarda quebrava com o erro #85 ("A
      // row was provided without id") — `listByRestaurant` (sem paginação) não tem esse `$group`
      // final, por isso só o caminho paginado quebrava.
      { $project: { _id: 0, customerId: '$_id', name: 1, phone: 1, totalOrders: 1, totalSpent: 1, lastOrderAt: 1, allowedPaymentMethods: 1 } },
      // QA B16 — uma linha por telefone (ver `phoneGroupKey`); o cadastro com o pedido mais recente dá nome e id.
      { $sort: { lastOrderAt: -1 } },
      {
        $group: {
          _id: phoneGroupKey('$phone', '$customerId'),
          customerId: { $first: '$customerId' },
          customerIds: { $push: '$customerId' },
          name: { $first: '$name' },
          phone: { $first: '$phone' },
          totalOrders: { $sum: '$totalOrders' },
          totalSpent: { $sum: '$totalSpent' },
          lastOrderAt: { $max: '$lastOrderAt' },
          allowedPaymentMethods: { $first: '$allowedPaymentMethods' },
        },
      },
      { $project: { _id: 0 } },
    ];

    // REQ-2 — nome ou telefone, parcial, case-insensitive; mesmo `$match` de `listByRestaurant`.
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      pipeline.push({ $match: { $or: [{ name: regex }, { phone: regex }] } });
    }

    pipeline.push({ $sort: { totalSpent: -1 } });
    pipeline.push({
      $facet: {
        items: [{ $skip: pagination.skip }, { $limit: pagination.limit }],
        totalCount: [{ $count: 'count' }],
      },
    });

    const [result] = await OrderModel.aggregate<CustomerSummaryFacetResult>(pipeline);

    const items = (result?.items ?? []).map((item) => ({
      customerId: item.customerId,
      mergedCustomerIds: mergedCustomerIds(item.customerIds),
      name: item.name,
      phone: item.phone,
      totalOrders: item.totalOrders,
      totalSpent: item.totalSpent,
      lastOrderAt: item.lastOrderAt ? new Date(item.lastOrderAt).toISOString() : undefined,
      allowedPaymentMethods: item.allowedPaymentMethods,
    }));

    return { items, total: result?.totalCount[0]?.count ?? 0 };
  }
}
