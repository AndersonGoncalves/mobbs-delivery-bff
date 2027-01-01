import { INinetyNineFoodDeliveryAddress, IOrder, IOrderEntregaDelivery, IOrderFiscal, IOrderItem, IOrderIFoodDispute, IOrderLalamoveDelivery, IOrderUberDelivery, ISalesSummary, OrderStatus, OrderType, PaymentMethod } from '../entities/order.entity';

/**
 * specs/0005-checkout REQ-2/REQ-5 — `create()` gera `orderNumber` (sequencial por
 * `restaurantId`) e `trackingToken` (aleatório) internamente, persiste o `Order` com
 * `status = 'aguardandoConfirmacao'` e grava o `Payment` correspondente (registro separado,
 * `docs/architecture/data-model.md` §Payment) — tudo responsabilidade da implementação de
 * persistência, não do controller.
 */
export interface NewOrderInput {
  id?: string;
  idempotencyKey?: string;
  customerId: string;
  restaurantId: string;
  items: IOrderItem[];
  orderType: OrderType;
  /** specs/0155-app-totem-autoatendimento REQ-14 / specs/0174-pdv-extensao-chrome-lateral REQ-22
   * / specs/0090-integracao-ifood REQ-3 / specs/0122-integracao-99food REQ-4 — ver
   * `IOrder.source`. */
  source?: 'totem' | 'operador-web' | 'operador-extensao' | 'ifood' | 'comanda' | '99food' | 'keeta' | 'rappi';
  /** specs/0122-integracao-99food — ver `IOrder.ninetyNineFoodOrderId`. */
  ninetyNineFoodOrderId?: string;
  /** specs/0235 — ver `IOrder.ifoodDeliveredBy`. */
  ifoodDeliveredBy?: string;
  /** specs/0130-integracao-99-entrega — ver `IOrder.ninetyNineFoodDeliveryAddress`. */
  ninetyNineFoodDeliveryAddress?: INinetyNineFoodDeliveryAddress;
  /** specs/0212-integracao-keeta — ver `IOrder.keetaOrderViewId`. */
  keetaOrderViewId?: string;
  /** specs/0308-integracao-rappi — ver `IOrder.rappiOrderId`/`IOrder.rappiStoreId`. */
  rappiOrderId?: string;
  rappiStoreId?: string;
  /** specs/0174-pdv-extensao-chrome-lateral REQ-22 — ver `IOrder.operatorId`. */
  operatorId?: string;
  deliveryAddress?: string;
  notes?: string;
  subtotal: number;
  deliveryFee: number;
  discount: number;
  total: number;
  paymentMethod: PaymentMethod;
  cardBrand?: string;
  /** specs/0022-cupons-desconto REQ-2/REQ-4 — ver `IOrder.couponCode`. */
  couponCode?: string;
  /** specs/0131-cashback-app REQ-4/REQ-5 — ver `IOrder.cashbackUsed`. */
  cashbackUsed?: number;
  /** specs/0080-troco-pagamento-dinheiro-checkout REQ-2 — ver `IOrder.cashChangeFor`. */
  cashChangeFor?: number;
  /** specs/0360 REQ-11 — ver `IOrder.scheduledFor`. */
  scheduledFor?: Date;
  initialStatus?: OrderStatus;
  /** specs/0337 REQ-1 — cria o `Payment` também num pedido `table` (balcão com Pix do Mercado Pago aguardando o
   * pagamento); sem isso, mesa/balcão não têm `Payment` (os pagamentos ficam em `tablePayments`). */
  trackPayment?: boolean;
  tableId?: string;
  tableName?: string;
  comandaNumber?: number;
  tableWaiter?: { id: string; name: string };
  serviceChargePercent?: number;
  serviceChargeAmount?: number;
  coverCharge?: number;
  tableAdjustment?: { type: 'discount' | 'surcharge'; mode: 'fixed' | 'percent'; value: number };
  tablePeopleCount?: number;
  tablePayments?: IOrder['tablePayments'];
  tableClosedAt?: string;
}

export interface IOrderRepository {
  create(input: NewOrderInput): Promise<IOrder>;

  /** REQ-1 (`specs/0006-acompanhamento-pedido`) — mais recente primeiro. */
  findManyByCustomer(customerId: string): Promise<IOrder[]>;

  findById(id: string): Promise<IOrder | null>;
  /** specs/0351 REQ-1 — só `id` e `source` dos pedidos do restaurante, em lote (Movimentos do Dia). */
  findSourcesByIds(restaurantId: string, ids: string[]): Promise<Array<Pick<IOrder, 'id' | 'source'>>>;
  findByIdempotencyKey(restaurantId: string, customerId: string, idempotencyKey: string): Promise<IOrder | null>;

  /** REQ-8 — resolve pelo token opaco, nunca pelo `id` sequencial/interno. */
  findByTrackingToken(token: string): Promise<IOrder | null>;

  /**
   * REQ-6 — quem decide **se** a transição é permitida (dono do pedido, status atual) é o
   * controller (`OrdersController`); este método só aplica a mudança e empilha em
   * `statusHistory`. `reason` (specs/0008-acompanhamento-vendas REQ-3) só é usado quando
   * `status === 'cancelado'` pela retaguarda.
   *
   * @deprecated specs/0361 REQ-14 — não usar em mudança de status: grava sem conferir o status anterior
   * (duas requisições simultâneas repetiam cashback/caixa/estorno). Use `transitionStatus`.
   */
  updateStatus(id: string, status: OrderStatus, changedBy?: string, reason?: string): Promise<IOrder>;

  /**
   * specs/0121 T016 — transição **condicional e atômica**: só aplica `to` se o pedido ainda está
   * em `from` no banco (um único `findOneAndUpdate` com o status no filtro). Retorna `null` quando
   * outro processo já mudou o status antes — quem chama trata como "nada a fazer". Usado pelos
   * avisos de entregador externo (Uber/99 Entrega), que podem chegar repetidos e simultâneos
   * (vários webhooks na mesma conta, reenvio do provedor).
   */
  transitionStatus(id: string, from: OrderStatus, to: OrderStatus, changedBy?: string, reason?: string): Promise<IOrder | null>;

  /** specs/0125 — atribui ou remove o motoboy responsável por uma entrega. */
  assignDeliveryMotoboy(id: string, motoboy?: { id: string; name: string }): Promise<IOrder>;

  findActiveTableOrder(restaurantId: string, tableId?: string): Promise<IOrder | null>;
  findClosedTableOrders(restaurantId: string, from: Date, to: Date): Promise<IOrder[]>;
  /** specs/0252 REQ-13 — mesa/balcão cancelados ("Cancelar atendimento") no período, pela data do cancelamento. */
  findCancelledTableOrders(restaurantId: string, from: Date, to: Date): Promise<IOrder[]>;
  updateTableOrder(id: string, restaurantId: string, patch: Partial<IOrder>): Promise<IOrder | null>;
  /** specs/0249 S29 — define/troca o garçom de um pedido de mesa, aberto OU fechado (nunca cancelado); `null` se não casar. */
  setTableWaiter(id: string, restaurantId: string, waiter: { id: string; name: string }): Promise<IOrder | null>;
  addTablePayment(id: string, restaurantId: string, payment: NonNullable<IOrder['tablePayments']>[number]): Promise<IOrder | null>;

  /**
   * Achado crítico da auditoria pré-produção (31/10/2026) — "fechar comanda ... vale desenhar a
   * idempotência certa desde o início": UMA chamada atômica (filtro + `$push`/`$set` num único
   * `findOneAndUpdate`, mesmo documento) em vez da sequência de 3 escritas separadas que o
   * código antigo fazia (pagamento por pagamento, depois `tableClosedAt`, depois `status`) — só
   * UMA chamada concorrente (seja ela um retry com a mesma `clientRequestId` ou um fechamento
   * genuinamente concorrente de outro operador) consegue casar o filtro `status não aberto` e
   * fechar de verdade; todas as outras recebem `null` (`TableOrderService.closeOrder` decide
   * depois se é uma repetição segura ou um conflito real).
   */
  closeTableOrder(
    id: string,
    restaurantId: string,
    input: { payments: NonNullable<IOrder['tablePayments']>; closedAt: string; clientRequestId: string; changedBy: string },
  ): Promise<IOrder | null>;

  /**
   * specs/0008-acompanhamento-vendas REQ-1 — pedidos em andamento (exclui `entregue`/
   * `cancelado`) do restaurante do operador logado, mais antigo primeiro (fila de atendimento —
   * diferente de `findManyByCustomer`, que é histórico e por isso mais recente primeiro).
   */
  findActiveByRestaurant(restaurantId: string): Promise<IOrder[]>;

  /** specs/0339 REQ-1 — vendas de balcão fechadas (`tableClosedAt >= closedSince`) sem `kitchenReadyAt`. */
  findRecentClosedCounterOrders(restaurantId: string, closedSince: string): Promise<IOrder[]>;

  /** specs/0339 REQ-2 — grava `kitchenReadyAt` (idempotente). */
  markKitchenReady(id: string, restaurantId: string, readyAt: string): Promise<void>;
  /** specs/0360 REQ-22/REQ-23 — grava quando o cupom sai e quando o pedido aparece no KDS (ao confirmar um agendado). */
  setScheduledRelease(id: string, release: { printReleaseAt: Date; kitchenReleaseAt: Date }): Promise<IOrder | null>;
  /** specs/0360 REQ-19/REQ-20 — agendados ainda em andamento (nem entregues nem cancelados). */
  countPendingScheduled(restaurantId: string): Promise<number>;
  /** specs/0360 REQ-27 — agendados (não cancelados) com `scheduledFor` em [from, to). */
  findScheduledBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]>;

  /**
   * specs/0137-papeis-garcom-motoboy REQ-3 — mesmo filtro de `findActiveByRestaurant`, restrito
   * às entregas atribuídas a um motoboy (`deliveryMotoboy.id`) — usado por
   * `GET /restaurants/me/orders/my-deliveries`, exclusivo do papel `motoboy`.
   */
  findActiveByRestaurantAndMotoboy(restaurantId: string, motoboyId: string): Promise<IOrder[]>;

  /** specs/0126 — pedidos de qualquer status criados no intervalo [from, to), mais antigos primeiro. */
  findByRestaurantBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]>;

  /** specs/0198-rastreamento-motoboy-tempo-real REQ-3 — ids distintos de motoboy com pelo menos
   * um pedido no `status` pedido (usado com `'saiuParaEntrega'`, pra saber quem rastrear no mapa). */
  findDistinctMotoboyIdsByStatus(restaurantId: string, status: OrderStatus): Promise<string[]>;

  /** specs/0127 — entregas atualmente concluídas, cuja mudança para entregue ocorreu em [from,to). */
  findDeliveredByRestaurantCompletedBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]>;

  /**
   * specs/0042 REQ-1/REQ-6 + T024 — pedidos que contam no faturamento, criados no intervalo `[start, end)`:
   * `entregue`, OU já pagos antes da entrega (Pix/cartão online do app, `isPaidBeforeDelivery`) a partir da
   * confirmação — mesma regra do caixa. Cancelado nunca entra.
   */
  findBillableByRestaurantBetween(restaurantId: string, start: Date, end: Date): Promise<IOrder[]>;

  /** specs/0106 REQ-2 — data do pedido entregue mais recente do restaurante (ou `null`). */
  findLastDeliveredAt(restaurantId: string): Promise<Date | null>;

  /**
   * Achado crítico de auditoria pré-produção (31/10/2026) — "painel da plataforma: 1 query
   * completa por restaurante + soma em JS": `PlatformController.buildRow` chamava
   * `findBillableByRestaurantBetween` (pedidos completos, só pra somar `total` em JS) + `findLastDeliveredAt`
   * — DUAS queries por restaurante, escalando com o número de restaurantes cadastrados na
   * plataforma. As duas agregações abaixo cobrem TODOS os restaurantes de uma vez, num só
   * round-trip ao Mongo cada. `revenueCents` arredonda cada pedido antes de somar (`$round` no
   * pipeline, mesmo papel de `Math.round` por pedido em `sumRevenueCents` — nunca soma os
   * `total` crus e arredonda só no final, que divergiria em cascata com muitos pedidos).
   */
  getMonthlyRevenueCentsByRestaurant(start: Date, end: Date): Promise<Map<string, number>>;
  getLastDeliveredAtByRestaurant(): Promise<Map<string, Date>>;

  /** REQ-4 — agregado por período, calculado on demand, nunca persistido. */
  getSalesSummary(restaurantId: string, periodStart: Date, periodEnd: Date): Promise<ISalesSummary>;
  getTableSalesBetween(restaurantId: string, from: Date, to: Date): Promise<number>;
  /** (achado real, pedido explícito do usuário) — mesmo raciocínio de `getTableSalesBetween`
   * acima, pro lado delivery/retirada: soma `total` dos pedidos "entregue" dentro do período. */
  getDeliverySalesBetween(restaurantId: string, from: Date, to: Date): Promise<number>;

  /**
   * Vendas cujo dinheiro entrou no intervalo: delivery/retirada marcados como entregues nesse
   * período, e pedidos de mesa que receberam `tablePayments` nesse período (mesmo que o pedido
   * tenha sido aberto antes).
   */
  findReceivedSalesBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]>;

  /**
   * specs/0213-caixa-pix-na-confirmacao REQ-6/REQ-7 — pedidos delivery/retirada em Pix cujo
   * `statusHistory` passou por `'confirmado'` no período (status atual pode ser qualquer um —
   * ainda em andamento, entregue, ou cancelado depois de confirmado).
   *
   * specs/0234 — também o cartão online do app do cliente (sem `source`, Mercado Pago): mesma regra de
   * `isPaidBeforeDelivery`.
   */
  findPaidBeforeDeliverySalesBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]>;

  /**
   * specs/0016-clientes-retaguarda REQ-3 — histórico de pedidos de um cliente **só neste
   * restaurante** (nunca cruza com pedidos do mesmo `Customer` em outro restaurante, já que
   * `Customer` é global — `docs/architecture/data-model.md`); mais recente primeiro, mesmo
   * critério de `findManyByCustomer`.
   */
  findManyByCustomerAndRestaurant(customerId: string, restaurantId: string): Promise<IOrder[]>;

  /**
   * specs/0022-cupons-desconto REQ-6 — quantos pedidos deste cliente, neste restaurante, já
   * usaram este código de cupom (`Order.couponCode`) — usado por `CouponsController.validate` e
   * por `POST /orders` pra aplicar o limite de uso por cliente. Conta todos os pedidos
   * independente de status (a spec não distingue pedido cancelado como "não usou o cupom").
   */
  countByCustomerAndCoupon(restaurantId: string, customerId: string, couponCode: string): Promise<number>;

  /**
   * specs/0026-selecao-clonar-excluir-busca-web REQ-5 — quantos pedidos (qualquer status,
   * inclusive entregue/cancelado) já tiveram esse produto em algum item — usado pra bloquear a
   * exclusão real de um produto já usado alguma vez.
   */
  countByProduct(restaurantId: string, productId: string): Promise<number>;

  /**
   * specs/0028-destaques-vendidos-banners REQ-2 — ranking de produtos por quantidade total
   * vendida, só considerando pedidos com status **entregue** (mesma regra de "venda realizada"
   * já usada em `getSalesSummary`/`totalRevenue`). Devolve só os ids, do mais pro menos vendido,
   * limitado a `limit` — calculado on demand a cada chamada, nunca persistido (mesmo raciocínio
   * de `getSalesSummary`: cache ficaria desatualizado a cada venda nova).
   */
  getBestSellingProductIds(restaurantId: string, limit: number): Promise<string[]>;

  /**
   * specs/0032-ajustes-diversos-rating-taxa-entrega REQ-6 — regra de negócio pra poder avaliar um
   * restaurante: o cliente precisa ter pelo menos um pedido `entregue` nele (mesma checagem que
   * "Peça novamente" usa, mas como um `exists` direto — não precisa da lista inteira de pedidos
   * só pra saber se existe algum).
   */
  hasDeliveredOrder(customerId: string, restaurantId: string): Promise<boolean>;

  /** specs/0249 S60 — se o restaurante já recebeu algum pedido (qualquer status/canal): a partir
   * do primeiro, a Home do dono/gerente mostra o painel do dia abaixo do checklist. */
  hasAnyOrder(restaurantId: string): Promise<boolean>;

  /** specs/0249 S54 — número do último pedido `entregue` do cliente no restaurante (o que motivou a
   * avaliação); `undefined` sem pedido entregue. */
  findLastDeliveredOrderNumber(customerId: string, restaurantId: string): Promise<number | undefined>;

  /**
   * specs/0032-ajustes-diversos-rating-taxa-entrega REQ-1 — ids distintos de produto já
   * comprados (pedido `entregue`) por este cliente, neste restaurante — decide o badge "Peça
   * novamente" no `HighlightsSection` do app.
   */
  getPurchasedProductIds(customerId: string, restaurantId: string): Promise<string[]>;

  /**
   * specs/0139-impressao-automatica-bridge REQ-2 — pedidos de `delivery`/`pickup` confirmados e
   * ainda não impressos automática ou manualmente (`autoPrintStatus !== 'printed'`), mais antigos primeiro.
   * Calculado ao vivo a cada chamada (não é uma fila persistida) — um pedido cancelado depois de
   * `confirmado` simplesmente deixa de aparecer na próxima consulta.
   * specs/0164-impressao-automatica-so-confirmado — pedido `aguardandoConfirmacao` nunca entra; o
   * gatilho é a confirmação (manual ou automática).
   * specs/0156-filtro-idade-impressao-automatica REQ-1 — `maxAgeMinutes` exclui pedido confirmado há
   * mais tempo que isso (desde a confirmação, specs/0164 REQ-3), evita despejar pedidos represados
   * quando o bridge volta a ficar online depois de ficar fora do ar.
   *
   * Pedido explícito do usuário (17/11/2026) — inclui também pedidos de `table` (mesa/balcão)
   * fechados (`status: 'entregue'`) e ainda não impressos, com a MESMA defesa de represamento, só
   * que a janela de idade conta a partir de `tableClosedAt` (fechamento), não de `confirmado` —
   * mesa nunca passa por esse status, e fica aberta facilmente por horas, então contar a partir da
   * criação/confirmação faria todo ticket de mesa chegar "velho demais" e nunca ser impresso.
   */
  findPendingAutoPrint(restaurantId: string, maxAgeMinutes: number): Promise<IOrder[]>;

  /** specs/0139-impressao-automatica-bridge REQ-3 — idempotente: confirmar de novo o mesmo pedido não dá erro. */
  markAutoPrinted(id: string, restaurantId: string): Promise<void>;

  /** Pedido explícito do usuário (16/11/2026) — mesmo padrão de `findPendingAutoPrint`, mas pro
   * cupom fiscal: pedidos com `fiscal.status === 'emitido'` ainda não impressos
   * (`fiscalPrintStatus !== 'printed'`), mais antigos primeiro. Mesma janela de idade
   * (`maxAgeMinutes`, desde `fiscal.emittedAt`) — sem ela, a bridge reconectando depois de ficar
   * offline imprimiria todas as notas represadas de uma vez. Calculado ao vivo, não é fila
   * persistida. */
  findPendingFiscalPrint(restaurantId: string, maxAgeMinutes: number): Promise<IOrder[]>;

  /** Pedido explícito do usuário (16/11/2026) — idempotente, mesmo padrão de `markAutoPrinted`. */
  markFiscalPrinted(id: string, restaurantId: string): Promise<void>;

  /** specs/0249 S68 (REQ-68) — pedidos já impressos (`autoPrintStatus === 'printed'`) e cancelados dentro da janela
   * (`maxAgeMinutes`, desde o cancelamento), com o aviso de cancelamento ainda não impresso. Calculado ao vivo. */
  findPendingCancelNoticePrint(restaurantId: string, maxAgeMinutes: number): Promise<IOrder[]>;

  /** specs/0249 S68 — idempotente, mesmo padrão de `markAutoPrinted`. */
  markCancelNoticePrinted(id: string, restaurantId: string): Promise<void>;

  /** Pedido explícito do usuário (16/11/2026) — volta `fiscalPrintStatus` pra ausente (pendente de
   * impressão). Chamado pelo `FiscalEmissionService` toda vez que uma nova emissão é autorizada,
   * pro caso raro de uma nota cancelada ser reemitida com sucesso num pedido cujo
   * `fiscalPrintStatus` já estava `'printed'` da nota anterior — sem isso, o cupom da nota NOVA
   * nunca entraria na fila de impressão. */
  resetFiscalPrintStatus(id: string): Promise<void>;

  /** specs/0091-integracao-fiscal-focusnfe — substitui `Order.fiscal` por completo (nunca
   * PATCH/merge parcial — quem chama, `FiscalEmissionService`, já monta o objeto inteiro a cada
   * transição de status fiscal). */
  updateFiscal(id: string, fiscal: IOrderFiscal): Promise<IOrder>;

  /** specs/0121-integracao-uber-entregas — substitui `Order.uberDelivery` por completo (mesmo
   * padrão de `updateFiscal`, nunca PATCH/merge parcial). */
  updateUberDelivery(id: string, uberDelivery: IOrderUberDelivery): Promise<IOrder>;

  /** specs/0235 — grava (ou substitui) a negociação de cancelamento do iFood do pedido. */
  updateIFoodDispute(id: string, dispute: IOrderIFoodDispute): Promise<IOrder | null>;

  /** specs/0121-integracao-uber-entregas REQ-3 — resolve o pedido a partir do `delivery_id` que
   * a própria Uber escolhe (diferente da FocusNFe, cujo `ref` É o `Order.id` — aqui precisa de
   * uma busca dedicada, já que o webhook só manda o `delivery_id` da Uber). */
  findByUberDeliveryId(restaurantId: string, deliveryId: string): Promise<IOrder | null>;

  /** specs/0130-integracao-99-entrega — mesmo padrão de `updateFiscal`/`updateUberDelivery`
   * acima, substitui `Order.entregaDelivery` por completo. */
  updateEntregaDelivery(id: string, entregaDelivery: IOrderEntregaDelivery): Promise<IOrder>;

  /** specs/0130-integracao-99-entrega — resolve o pedido a partir do `order_id` (99Food order
   * ID) que o webhook `deliveryStatus` manda — diferente de `findByUberDeliveryId`, não precisa
   * do `restaurantId` antes porque `ninetyNineFoodOrderId` já é globalmente único. */
  findByNinetyNineFoodOrderId(orderId: string): Promise<IOrder | null>;

  /** specs/0212-integracao-keeta — resolve o pedido a partir do `keetaOrderViewId`; usado pelo
   * `KeetaWebhookController` pra deduplicar reentregas do evento `1001` (a Keeta reentrega até
   * 3x se não receber ACK) antes de criar um `Order` novo. */
  findByKeetaOrderViewId(orderViewId: string): Promise<IOrder | null>;

  /** specs/0307-integracao-lalamove — substitui `Order.lalamoveDelivery` por completo. */
  updateLalamoveDelivery(id: string, lalamoveDelivery: IOrderLalamoveDelivery): Promise<IOrder>;

  /** specs/0307 REQ-7 — resolve o pedido pelo id da Lalamove, atual ou anterior (cancel-and-clone). */
  findByLalamoveOrderId(restaurantId: string, lalamoveOrderId: string): Promise<IOrder | null>;

  /** specs/0308-integracao-rappi — dedupe de webhook + polling e eventos de status. */
  findByRappiOrderId(rappiOrderId: string): Promise<IOrder | null>;

  /** specs/0308 REQ-8 — grava a marca só se ainda não existir; devolve `true` se gravou agora. */
  markRappiReadyNotified(id: string): Promise<boolean>;
}
