import { randomUUID } from 'crypto';
import { orderItemLineTotal, roundCents } from '../../../orders/domain/line-total';
import { applyOrderItemWeight, assertOrderItemQuantities } from '../../../orders/domain/order-item-quantity';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from 'restify-errors';
import { ICustomerRepository } from '../../../customers/domain/repositories/customer.repository.interface';
import { IProductRepository } from '../../../catalog/domain/repositories/product.repository.interface';
import { IOrder, IOrderItem, IOrderItemSelection } from '../../../orders/domain/entities/order.entity';
import { IProductAdditionalGroup } from '../../../catalog/domain/entities/product.entity';
import { IOrderRepository } from '../../../orders/domain/repositories/order.repository.interface';
import { StockReservationService } from '../../../orders/domain/services/stock-reservation.service';
import { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import { IRestaurantTableRepository } from '../repositories/table.repository.interface';
import { ITableWaiterRepository } from '../repositories/waiter.repository.interface';
import { ITableMapLayoutRepository } from '../repositories/table-map-layout.repository.interface';
import { IRestaurantOperatorRepository } from '../../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { ICashRegisterService } from '../../../financeiro/domain/services/i-cash-register.service';
import { FiscalEmissionService } from '../../../fiscal-integration/domain/services/fiscal-emission.service';
import { OperatorRole } from '../../../restaurant-operators/domain/entities/restaurant-operator.entity';
import type { PendingMercadoPagoPixCanceller } from '../../../orders/domain/services/pending-mercado-pago-pix-canceller';
import type { CashMovementOperator } from '../../../financeiro/domain/repositories/cash-register.repository.interface';

type SelectionInput = { groupName: string; optionName: string; nestedSelections?: SelectionInput[] };
type Adjustment = NonNullable<IOrder['tableAdjustment']>;

/**
 * specs/0214-estorno-sobrepagamento-mesa REQ-1 — lançada por `assertNoUnhandledOverpayment`
 * quando uma edição (reduzir item, aplicar ajuste) deixaria o pedido com saldo pago maior que o
 * novo total, sem confirmação explícita do operador. Capturada no controller
 * (`table-service.controller.ts`) e convertida em `409 { requiresConfirmation: true, ... }` —
 * mesmo contrato HTTP já usado em `raw-materials`/`additional-group-templates` (desativar com
 * produtos vinculados), ainda que o mecanismo aqui seja "lança e captura" em vez do "pré-checa no
 * controller" usado lá (a checagem real de totais mora toda em `TableOrderService`, não faz
 * sentido duplicá-la no controller só pra bater 100% com o outro estilo).
 */
/** specs/0249 U30 — operador logado que faz a chamada (sessão), usado na atribuição do garçom. */
/** specs/0393 REQ-9 — tentativa de tirar a comanda de outro garçom sem ser dono/gerente (403; o controller audita). */
export class WaiterChangeForbiddenError extends ForbiddenError {
  constructor(
    readonly order: IOrder,
    readonly currentWaiter: NonNullable<IOrder['tableWaiter']>,
    readonly requestedWaiter: NonNullable<IOrder['tableWaiter']>,
  ) {
    super(`A comanda ${order.comandaNumber} está com ${currentWaiter.name}. Só dono ou gerente troca a comanda de outro garçom.`);
  }
}

export interface TableOrderActor {
  operatorId?: string;
  role?: OperatorRole;
}

/** specs/0385 — loja com comanda e "Só comandas" (padrão quando a comanda está ligada). */
function isComandasOnly(restaurant: { selfServicePaymentFlow?: string; selfServiceTableMode?: string } | null | undefined) {
  return restaurant?.selfServicePaymentFlow === 'table' && (restaurant.selfServiceTableMode ?? 'comandas-only') === 'comandas-only';
}

/** specs/0386 REQ-1 — limite de consumo da comanda (só com a comanda ligada); `undefined` = sem limite. */
function comandaSpendingLimit(order: Pick<IOrder, 'comandaNumber'>, restaurant: { selfServicePaymentFlow?: string; selfServiceComandaSpendingLimit?: number } | null | undefined) {
  if (order.comandaNumber === undefined || order.comandaNumber === null) return undefined;
  if (restaurant?.selfServicePaymentFlow !== 'table') return undefined;
  return restaurant.selfServiceComandaSpendingLimit || undefined;
}

function comandaLimitMessage(comandaNumber: number, limit: number) {
  const value = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(limit).replace(/\u00a0/g, ' ');
  return `A comanda ${comandaNumber} chegou ao limite de consumo (${value}). Receba uma parte no caixa para lançar mais.`;
}

/** specs/0393 REQ-2 — motivo gravado quando um atendimento sem nada lançado é cancelado sem motivo. */
export const EMPTY_ORDER_CANCEL_REASON = 'Atendimento sem itens lançados';

export class OverpaymentRequiresConfirmationError extends Error {
  constructor(
    public readonly alreadyPaid: number,
    public readonly newTotal: number,
    public readonly excess: number,
  ) {
    super('Esta mudança deixaria o pedido com saldo pago maior que o novo total — confirme para aplicar mesmo assim.');
  }
}

function calculateTotals(order: IOrder, items: IOrderItem[], patch: Partial<IOrder> = {}) {
  // specs/0379 REQ-7 — mesma soma de linhas arredondadas do pedido.
  const subtotal = roundCents(items.reduce((sum, item) => sum + orderItemLineTotal(item), 0));
  const serviceChargePercent = patch.serviceChargePercent ?? order.serviceChargePercent ?? 0;
  const serviceChargeAmount = subtotal * serviceChargePercent / 100;
  const coverCharge = patch.coverCharge ?? order.coverCharge ?? 0;
  const tableAdjustment = patch.tableAdjustment === undefined ? order.tableAdjustment : patch.tableAdjustment;
  const beforeAdjustment = subtotal + serviceChargeAmount + coverCharge;
  const adjustmentAmount = tableAdjustment
    ? tableAdjustment.mode === 'percent' ? beforeAdjustment * tableAdjustment.value / 100 : tableAdjustment.value
    : 0;
  const discount = tableAdjustment?.type === 'discount' ? Math.min(beforeAdjustment, adjustmentAmount) : 0;
  const total = Math.max(0, beforeAdjustment + (tableAdjustment?.type === 'surcharge' ? adjustmentAmount : -discount));
  return { subtotal, serviceChargePercent, serviceChargeAmount, coverCharge, tableAdjustment, discount, total };
}

function resolveSelections(groups: IProductAdditionalGroup[], selections: SelectionInput[]): { resolved: IOrderItemSelection[]; extra: number } {
  const groupNames = new Set(groups.map((group) => group.name));
  if (selections.some((selection) => !groupNames.has(selection.groupName))) throw new BadRequestError('Adicional não pertence ao produto');

  let extra = 0;
  const resolved: IOrderItemSelection[] = [];
  for (const group of groups) {
    const selected = selections.filter((selection) => selection.groupName === group.name);
    if (selected.length < group.minSelections || selected.length > group.maxSelections) {
      throw new BadRequestError(`Selecione entre ${group.minSelections} e ${group.maxSelections} opção(ões) em ${group.name}`);
    }
    for (const selection of selected) {
      const option = group.options.find((candidate) => candidate.name === selection.optionName);
      if (!option) throw new BadRequestError(`Opção inválida em ${group.name}`);
      const nested = resolveSelections(option.nestedAdditionalGroups ?? [], selection.nestedSelections ?? []);
      const priceDelta = option.priceDelta ?? 0;
      extra += priceDelta + nested.extra;
      resolved.push({
        groupName: group.name,
        optionName: option.name,
        priceDelta,
        ...(option.linkedProductId ? { linkedProductId: option.linkedProductId } : {}),
        ...(option.rawMaterialId ? { rawMaterialId: option.rawMaterialId } : {}),
        ...(nested.resolved.length > 0 ? { nestedSelections: nested.resolved } : {}),
      });
    }
  }
  return { resolved, extra };
}

export class TableOrderService {
  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly tableRepository: IRestaurantTableRepository,
    // specs/0119/0120 — cadastro informativo de garçom, ainda usado pelas rotas CRUD de
    // `/restaurants/me/waiters` (`TableServiceController`); não mais pelo seletor de garçom da
    // mesa abaixo (`getFloor`/`openOrder`), que passou a usar `RestaurantOperator` (specs/0137).
    private readonly waiterRepository: ITableWaiterRepository,
    private readonly layoutRepository: ITableMapLayoutRepository,
    private readonly productRepository: IProductRepository,
    private readonly customerRepository: ICustomerRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly stockReservationService: StockReservationService,
    // specs/0137-papeis-garcom-motoboy REQ-7 — seletor de garçom da mesa passa a listar
    // `RestaurantOperator` com papel `garcom`, não mais `TableWaiter`.
    private readonly restaurantOperatorRepository: IRestaurantOperatorRepository,
    private readonly cashRegisterService?: ICashRegisterService,
    // specs/0202-emissao-fiscal-pedidos-mesa — mesmo gatilho fiscal que `OrdersController` já usa
    // pra delivery/retirada (status "entregue"), passando a existir também aqui (mesa e balcão,
    // já que balcão também é `orderType: 'table'`, só sem `tableId`, ver `closeOrder` abaixo).
    private readonly fiscalEmissionService?: FiscalEmissionService,
    // specs/0337 REQ-4/REQ-5 — balcão com Pix do Mercado Pago pendente: cancelar ou fechar à mão cancela a cobrança.
    private readonly pendingPixCanceller?: Pick<PendingMercadoPagoPixCanceller, 'cancel'>,
  ) {}

  // specs/0249 U30 — `actor` é o operador logado (vindo de `restaurantOperatorMiddleware`, nunca do
  // corpo da requisição): quando é um garçom ativo, `currentWaiterId` diz à web qual garçom
  // pré-selecionar ao abrir a mesa (a atribuição de verdade acontece em `openOrder`).
  async getFloor(restaurantId: string, actor?: TableOrderActor) {
    const [tables, activeOrders, layout, operators, restaurant] = await Promise.all([
      this.tableRepository.listByRestaurant(restaurantId),
      this.orderRepository.findActiveByRestaurant(restaurantId),
      this.layoutRepository.getByRestaurant(restaurantId),
      this.restaurantOperatorRepository.listByRestaurant(restaurantId),
      this.restaurantRepository.findById(restaurantId),
    ]);
    const tableOrders = activeOrders.filter((order) => order.orderType === 'table');
    return {
      tables: tables.map((table) => ({ ...table, order: tableOrders.find((order) => order.id === table.activeOrderId) ?? null })),
      // specs/0379 REQ-31 — comanda numerada não tem mesa, mas também não é balcão: lista própria, por número.
      counterOrders: tableOrders.filter((order) => !order.tableId && order.comandaNumber === undefined),
      // specs/0379 REQ-31 — o tablet só mostra "Comandas" quando a loja usa o self-service "paga na saída".
      comandasEnabled: restaurant?.selfServicePaymentFlow === 'table',
      // specs/0385 REQ-7 — mesa não abre conta (só comanda); as telas escondem "Abrir atendimento".
      comandasOnly: isComandasOnly(restaurant),
      comandaOrders: tableOrders
        .filter((order) => !order.tableId && order.comandaNumber !== undefined)
        .sort((a, b) => (a.comandaNumber ?? 0) - (b.comandaNumber ?? 0)),
      // specs/0137-papeis-garcom-motoboy REQ-7/AC-7 — lista de garçons do seletor vem dos
      // `RestaurantOperator` com papel `garcom` ativos, não mais do cadastro `TableWaiter`
      // (specs/0120 REQ-4, mantido só como listagem de leitura, sem uso aqui). (ajuste, pedido
      // explícito do usuário) — `name` agora é `operator.name || operator.email` (campo `name`
      // opcional acrescentado ao `RestaurantOperator`); antes era sempre o e-mail.
      waiters: operators
        .filter((operator) => operator.role === 'garcom' && operator.isActive)
        .map((operator) => ({ id: operator.id, restaurantId: operator.restaurantId, name: operator.name || operator.email, isActive: operator.isActive })),
      decorations: layout.decorations,
      spendingLimit: layout.spendingLimit,
      // specs/0386 REQ-5 — a tela destaca a comanda que chegou ao limite.
      comandaSpendingLimit: restaurant?.selfServicePaymentFlow === 'table' ? restaurant.selfServiceComandaSpendingLimit || undefined : undefined,
      counterPositions: layout.counterPositions ?? {},
      liveMusicDays: layout.liveMusicDays,
      currentWaiterId: actor?.role === 'garcom' && operators.some((operator) => operator.id === actor.operatorId && operator.role === 'garcom' && operator.isActive)
        ? actor.operatorId
        : undefined,
    };
  }

  async getActiveOrders(restaurantId: string) {
    return (await this.orderRepository.findActiveByRestaurant(restaurantId)).filter((order) => order.orderType === 'table');
  }

  async getClosedHistory(restaurantId: string, from: Date, to: Date) {
    return this.orderRepository.findClosedTableOrders(restaurantId, from, to);
  }

  /** specs/0252 REQ-13 — aba "Cancelados" de Atendimento de mesas. */
  async getCancelledHistory(restaurantId: string, from: Date, to: Date) {
    return this.orderRepository.findCancelledTableOrders(restaurantId, from, to);
  }

  async getOrder(restaurantId: string, orderId: string) {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.restaurantId !== restaurantId || order.orderType !== 'table') throw new NotFoundError('Pedido de mesa não encontrado');
    return order;
  }

  async openOrder(restaurantId: string, input: { tableId?: string | null; waiterId?: string | null; origin?: 'web' | 'comanda' }, actor?: TableOrderActor) {
    const table = input.tableId ? await this.tableRepository.findById(input.tableId, restaurantId) : null;
    if (input.tableId && !table) throw new NotFoundError('Mesa não encontrada');
    // specs/0385 REQ-7 — "Só comandas": a mesa não abre conta (vale para web, tablet e qualquer cliente). Balcão e
    // Drive-Thru (sem mesa) continuam.
    if (table && isComandasOnly(await this.restaurantRepository.findById(restaurantId))) {
      throw new ConflictError('Esta loja atende as mesas só por comanda.');
    }
    if (table && (table.activeOrderId || await this.orderRepository.findActiveTableOrder(restaurantId, table.id))) {
      throw new ConflictError('Esta mesa já está ocupada');
    }

    const order = await this.createTableOrder(restaurantId, {
      tableId: table?.id,
      tableName: table?.name ?? 'Balcão',
      origin: input.origin,
      waiterId: input.waiterId || (actor?.role === 'garcom' ? actor.operatorId : undefined),
    });

    if (table && !(await this.tableRepository.claimForOrder(table.id, restaurantId, order.id))) {
      await this.orderRepository.transitionStatus(order.id, order.status, 'cancelado', restaurantId, 'Mesa ocupada por outra abertura concorrente');
      throw new ConflictError('Esta mesa já está ocupada');
    }
    return order;
  }

  /**
   * specs/0249 S29 — define/troca o garçom de um pedido de mesa, aberto ou já fechado (o aviso do repasse de garçom
   * lista os fechados sem garçom pro dono corrigir). Mesma validação de `openOrder`: operador ativo, da loja, com papel
   * Garçom. Pedido cancelado não entra no repasse, então não aceita. Devolve também o garçom anterior (registro de
   * atividades).
   */
  /**
   * specs/0379 REQ-20/REQ-28/REQ-29 — "lançar na comanda 23": devolve a comanda 23 aberta ou abre uma nova. Só com o
   * self-service "paga na saída" ligado e dentro da faixa configurada. Dois lançamentos ao mesmo tempo na mesma
   * comanda livre: a trava (`claimComanda`) deixa um só pedido; o outro é cancelado e quem chamou recebe o vencedor.
   */
  async openComanda(restaurantId: string, number: number, input: { origin?: 'web' | 'comanda' } = {}, actor?: TableOrderActor): Promise<IOrder> {
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    if (!restaurant || restaurant.selfServicePaymentFlow !== 'table') {
      throw new BadRequestError('Comandas estão desligadas. Ligue "Pesa, come e paga na saída com comanda" nas configurações do self-service.');
    }
    const min = restaurant.selfServiceComandaMin ?? 1;
    const max = restaurant.selfServiceComandaMax ?? 999;
    if (!Number.isInteger(number) || number < min || number > max) throw new BadRequestError(`Comanda fora da faixa de ${min} a ${max}`);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const lockedOrderId = await this.tableRepository.findComandaOrderId(restaurantId, number);
      const locked = lockedOrderId ? await this.orderRepository.findById(lockedOrderId) : null;
      if (locked && locked.restaurantId === restaurantId && locked.orderType === 'table' && !['entregue', 'cancelado'].includes(locked.status)) {
        return locked;
      }
      const created = await this.createTableOrder(restaurantId, {
        tableName: `Comanda ${number}`,
        comandaNumber: number,
        origin: input.origin,
        waiterId: actor?.role === 'garcom' ? actor.operatorId : undefined,
      });
      if (await this.tableRepository.claimComanda(restaurantId, number, created.id, lockedOrderId ?? undefined)) return created;
      await this.orderRepository.transitionStatus(created.id, created.status, 'cancelado', restaurantId, `Comanda ${number} aberta ao mesmo tempo por outra pessoa`);
    }
    throw new ConflictError(`Não foi possível abrir a comanda ${number}. Tente de novo.`);
  }

  /** specs/0379 REQ-30 — mesa onde o cliente da comanda sentou (texto livre, opcional; vazio apaga). */
  async setComandaTable(restaurantId: string, orderId: string, table: string | null) {
    const order = await this.findOpenOrder(restaurantId, orderId);
    if (order.comandaNumber === undefined) throw new BadRequestError('Só comanda tem mesa informada');
    // '' apaga (o repositório não devolve texto vazio).
    const updated = await this.orderRepository.updateTableOrder(order.id, restaurantId, { comandaTable: table?.trim() ?? '' });
    if (!updated) throw new ConflictError('O pedido não está mais aberto');
    return updated;
  }

  async setWaiter(restaurantId: string, orderId: string, waiterId: string) {
    const order = await this.getOrder(restaurantId, orderId);
    if (order.status === 'cancelado') throw new ConflictError('Pedido cancelado não pode ter o garçom alterado');
    const waiterOperator = await this.restaurantOperatorRepository.findById(waiterId);
    if (!waiterOperator || waiterOperator.restaurantId !== restaurantId || waiterOperator.role !== 'garcom' || !waiterOperator.isActive) {
      throw new NotFoundError('Garçom ativo não encontrado');
    }
    const waiter = { id: waiterOperator.id, name: waiterOperator.name || waiterOperator.email };
    const updated = await this.orderRepository.setTableWaiter(order.id, restaurantId, waiter);
    if (!updated) throw new ConflictError('Pedido cancelado não pode ter o garçom alterado');
    return { order: updated, previousWaiter: order.tableWaiter };
  }

  /**
   * specs/0379 REQ-38 — garçom escolhido no painel da mesa vai para as comandas dela. A web manda só as comandas que
   * devem mudar (ela já perguntou antes de trocar quem tinha outro garçom).
   */
  async setComandasWaiter(restaurantId: string, orderIds: string[], waiterId: string, actor?: TableOrderActor) {
    const waiterOperator = await this.restaurantOperatorRepository.findById(waiterId);
    if (!waiterOperator || waiterOperator.restaurantId !== restaurantId || waiterOperator.role !== 'garcom' || !waiterOperator.isActive) {
      throw new NotFoundError('Garçom ativo não encontrado');
    }
    const waiter = { id: waiterOperator.id, name: waiterOperator.name || waiterOperator.email };
    const results: { order: IOrder; previousWaiter?: IOrder['tableWaiter'] }[] = [];
    for (const orderId of orderIds) {
      const order = await this.findOpenOrder(restaurantId, orderId);
      if (order.comandaNumber === undefined || order.comandaNumber === null) throw new BadRequestError('Só comanda recebe o garçom da mesa');
      if (order.tableWaiter?.id === waiter.id) { results.push({ order, previousWaiter: order.tableWaiter }); continue; }
      // specs/0393 REQ-9 — o garçom define o repasse: tirar a comanda de outro garçom é só para dono/gerente.
      if (order.tableWaiter && actor?.role !== 'dono' && actor?.role !== 'gerente') {
        throw new WaiterChangeForbiddenError(order, order.tableWaiter, waiter);
      }
      // A taxa de serviço continua só manual (pedido do usuário 31/12/2026).
      const updated = await this.orderRepository.updateTableOrder(order.id, restaurantId, { tableWaiter: waiter });
      if (!updated) throw new ConflictError(`A comanda ${order.comandaNumber} não está mais aberta`);
      results.push({ order: updated, previousWaiter: order.tableWaiter });
    }
    return results;
  }

  /** specs/0379 REQ-38 — garçom (papel Garçom, ativo) lançando em comanda sem garçom passa a ser o garçom dela. */
  private async comandaWaiterFromActor(restaurantId: string, order: IOrder, actor?: TableOrderActor): Promise<Partial<IOrder>> {
    if (order.comandaNumber === undefined || order.comandaNumber === null || order.tableWaiter) return {};
    if (actor?.role !== 'garcom' || !actor.operatorId) return {};
    const operator = await this.restaurantOperatorRepository.findById(actor.operatorId);
    if (!operator || operator.restaurantId !== restaurantId || operator.role !== 'garcom' || !operator.isActive) return {};
    return { tableWaiter: { id: operator.id, name: operator.name || operator.email } };
  }

  async addItem(restaurantId: string, orderId: string, input: { productId: string; quantity: number; selections: SelectionInput[]; notes?: string; operationId: string; weighedKg?: number; weightSource?: IOrderItem['weightSource'] }, actor?: TableOrderActor) {
    const order = await this.findOpenOrder(restaurantId, orderId);

    // Achado crítico da auditoria pré-produção (31/10/2026) — "sem idempotência real": antes,
    // `operationId` só servia de prefixo pra reserva de estoque (e nem isso de forma confiável,
    // já que o `item.id` abaixo era sorteado de novo em CADA chamada, quebrando até aquele
    // dedup); a linha do pedido em si nunca checava se já tinha sido adicionada. Usar
    // `operationId` como o próprio `id` do item resolve os dois problemas de uma vez: um retry
    // com a MESMA chave encontra o item já lançado e devolve o pedido sem duplicar a linha
    // (nem tentar reservar estoque de novo).
    const alreadyAdded = order.items.find((item) => item.id === input.operationId);
    if (alreadyAdded) return order;

    const layout = order.tableId ? await this.layoutRepository.getByRestaurant(restaurantId) : null;
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    // specs/0386 REQ-2/REQ-3 — comanda no limite não aceita item; o prato pesado (D1) sempre entra.
    const comandaLimit = input.weighedKg === undefined ? comandaSpendingLimit(order, restaurant) : undefined;
    if (comandaLimit && this.balanceDue(order) >= comandaLimit) {
      throw new ConflictError(comandaLimitMessage(order.comandaNumber!, comandaLimit));
    }
    if (order.tableId) {
      const currentBalance = this.balanceDue(order);
      if (layout.spendingLimit && currentBalance >= layout.spendingLimit) {
        throw new ConflictError('Limite de consumo atingido. Registre um pagamento parcial para incluir novos itens.');
      }
    }

    const product = await this.productRepository.findById(input.productId);
    if (!product || product.restaurantId !== restaurantId || !product.isAvailable) throw new NotFoundError('Produto disponível não encontrado');
    const selections = resolveSelections(product.additionalGroups ?? [], input.selections);
    // specs/0379 REQ-21 — decimal só para produto por peso (0,001 a 50 kg); o resto continua inteiro.
    const rawItem: IOrderItem = {
      id: input.operationId,
      productId: product.id,
      productName: product.name,
      quantity: input.quantity,
      // specs/0249 S22 — mesa/balcão também cobra o preço promocional vigente agora (dia/horário);
      // `findById` já resolve `promotionalPrice` (e o desconto das opções vinculadas em `selections`).
      unitPrice: (product.promotionalPrice ?? product.price) + selections.extra,
      selections: selections.resolved,
      notes: input.notes?.trim() || undefined,
      ...(input.weighedKg !== undefined ? { weighedKg: input.weighedKg } : {}),
      ...(input.weightSource ? { weightSource: input.weightSource } : {}),
    };
    assertOrderItemQuantities([rawItem], new Map([[product.id, product]]), { allowWeighed: true });
    // Peso cobrado (com a cobrança mínima), `soldByWeight`/`unit: 'KG'` e a origem do peso; item por unidade fica igual.
    const item = applyOrderItemWeight(rawItem, product);
    const itemsBeforeReservation = [...order.items, item];
    const waiterPatch = await this.comandaWaiterFromActor(restaurantId, order, actor);
    const totals = calculateTotals(order, itemsBeforeReservation, waiterPatch);
    const paid = (order.tablePayments ?? []).reduce((sum, payment) => sum + payment.amount, 0);
    if (layout?.spendingLimit && totals.total - paid > layout.spendingLimit) {
      throw new ConflictError('Este item ultrapassaria o limite de consumo configurado. Registre um pagamento parcial antes de continuar.');
    }
    if (comandaLimit && !item.soldByWeight && totals.total - paid > comandaLimit) {
      throw new ConflictError(comandaLimitMessage(order.comandaNumber!, comandaLimit));
    }
    const [reservedItem] = await this.stockReservationService.reserveOrderItems(
      restaurantId,
      [item],
      restaurant?.stockControlEnabled ?? false,
      order.id,
      input.operationId,
      // specs/0249 S44 — pedido de mesa já existe: grava "Venda — Pedido #N" direto.
      order.orderNumber,
    );
    const items = [...order.items, reservedItem];
    const updated = await this.orderRepository.updateTableOrder(order.id, restaurantId, { items, ...waiterPatch, ...totals });
    if (!updated) {
      await this.stockReservationService.releaseOrderReservations(restaurantId, order.id, [reservedItem]);
      throw new ConflictError('O pedido não está mais aberto');
    }
    return updated;
  }

  async setItemQuantity(restaurantId: string, orderId: string, itemId: string, quantity: number, operationId: string, confirmed = false, cashOperator?: CashMovementOperator) {
    const order = await this.findOpenOrder(restaurantId, orderId);
    const currentItem = order.items.find((item) => item.id === itemId);
    if (!currentItem) throw new NotFoundError('Item do pedido não encontrado');
    // specs/0379 REQ-21 — o peso não muda por quantidade: para corrigir, remove a linha e pesa de novo.
    if (currentItem.soldByWeight && quantity !== 0) throw new BadRequestError('Item vendido por peso: remova a linha e pese de novo');
    const delta = quantity - currentItem.quantity;
    const itemsBeforeReservation = quantity === 0
      ? order.items.filter((item) => item.id !== itemId)
      : order.items.map((item) => item.id === itemId ? { ...item, quantity } : item);
    const totals = calculateTotals(order, itemsBeforeReservation);
    if (quantity > currentItem.quantity && order.tableId) {
      const layout = await this.layoutRepository.getByRestaurant(restaurantId);
      const paid = (order.tablePayments ?? []).reduce((sum, payment) => sum + payment.amount, 0);
      if (layout.spendingLimit && totals.total - paid > layout.spendingLimit) {
        throw new ConflictError('Este item ultrapassaria o limite de consumo configurado. Registre um pagamento parcial antes de continuar.');
      }
    }
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    // specs/0386 REQ-2 — aumentar a quantidade numa comanda também respeita o limite dela.
    const comandaLimit = quantity > currentItem.quantity ? comandaSpendingLimit(order, restaurant) : undefined;
    if (comandaLimit) {
      const paidSoFar = (order.tablePayments ?? []).reduce((sum, payment) => sum + payment.amount, 0);
      if (totals.total - paidSoFar > comandaLimit) throw new ConflictError(comandaLimitMessage(order.comandaNumber!, comandaLimit));
    }
    // specs/0214-estorno-sobrepagamento-mesa REQ-1/REQ-2 — reduzir quantidade (ou remover,
    // quantity 0) pode deixar o pedido sobre-pago; lançado ANTES de mexer em estoque/persistência,
    // pra nunca aplicar a mudança sem confirmação quando há excedente.
    const excess = this.assertNoUnhandledOverpayment(order, totals.total, confirmed);
    const reservations = delta < 0 || restaurant?.stockControlEnabled
      ? await this.stockReservationService.resizeItemReservations(restaurantId, order.id, currentItem, delta, operationId, order.orderNumber)
      : currentItem.stockReservations ?? [];
    const items = quantity === 0
      ? itemsBeforeReservation
      : itemsBeforeReservation.map((item) => item.id === itemId ? { ...item, stockReservations: reservations } : item);
    const updated = await this.orderRepository.updateTableOrder(order.id, restaurantId, { items, ...totals });
    if (!updated) {
      if (delta > 0) {
        const addedReservations = reservations.filter((reservation) => reservation.operationId.startsWith(`${operationId}:`));
        await this.stockReservationService.releaseOrderReservations(restaurantId, order.id, [{ ...currentItem, stockReservations: addedReservations }]);
      } else if (delta < 0) {
        await this.stockReservationService.resizeItemReservations(restaurantId, order.id, currentItem, -delta, `${operationId}:rollback`);
      }
      throw new ConflictError('O pedido não está mais aberto');
    }
    if (excess > 0) await this.tryRefundOverpayment(updated, excess, cashOperator);
    return updated;
  }

  async groupDuplicateItems(restaurantId: string, orderId: string) {
    const order = await this.findOpenOrder(restaurantId, orderId);
    const groups = new Map<string, IOrderItem>();
    for (const item of order.items) {
      // specs/0379 REQ-21 — cada pesagem é uma linha própria: nunca junta.
      const key = item.soldByWeight ? `weighed:${item.id}` : JSON.stringify([item.productId, item.unitPrice, item.selections ?? [], item.notes ?? '']);
      const existing = groups.get(key);
      if (existing) {
        existing.quantity += item.quantity;
        existing.stockReservations = [...(existing.stockReservations ?? []), ...(item.stockReservations ?? [])];
      }
      else groups.set(key, { ...item });
    }
    const items = [...groups.values()];
    const updated = await this.orderRepository.updateTableOrder(order.id, restaurantId, { items, ...calculateTotals(order, items) });
    if (!updated) throw new ConflictError('O pedido não está mais aberto');
    return updated;
  }

  async updateAdjustments(restaurantId: string, orderId: string, input: {
    serviceChargePercent?: number;
    coverCharge?: number | null;
    adjustment?: Adjustment | null;
    peopleCount?: number | null;
    confirmed?: boolean;
  }, cashOperator?: CashMovementOperator) {
    const order = await this.findOpenOrder(restaurantId, orderId);
    const patch = {
      serviceChargePercent: input.serviceChargePercent ?? order.serviceChargePercent ?? 0,
      coverCharge: input.coverCharge ?? (input.coverCharge === null ? 0 : order.coverCharge ?? 0),
      tableAdjustment: input.adjustment === undefined ? order.tableAdjustment : input.adjustment ?? undefined,
      tablePeopleCount: input.peopleCount === undefined ? order.tablePeopleCount : input.peopleCount ?? undefined,
    };
    const totals = calculateTotals(order, order.items, patch);
    // specs/0214-estorno-sobrepagamento-mesa REQ-1/REQ-2 — mesma checagem de `setItemQuantity`:
    // um desconto/taxa pode deixar o pedido sobre-pago.
    const excess = this.assertNoUnhandledOverpayment(order, totals.total, input.confirmed ?? false);
    const updated = await this.orderRepository.updateTableOrder(order.id, restaurantId, { ...patch, ...totals });
    if (!updated) throw new ConflictError('O pedido não está mais aberto');
    if (excess > 0) await this.tryRefundOverpayment(updated, excess, cashOperator);
    return updated;
  }

  async addPartialPayment(restaurantId: string, orderId: string, method: IOrder['paymentMethod'], amount: number, operatorId: string, cashOperator?: CashMovementOperator) {
    const order = await this.findOpenOrder(restaurantId, orderId);
    const balance = this.balanceDue(order);
    if (amount >= balance) throw new BadRequestError('O pagamento parcial deve ser menor que o saldo em aberto');
    const paymentId = randomUUID();
    const updated = await this.orderRepository.addTablePayment(order.id, restaurantId, {
      id: paymentId, method, amount, paidAt: new Date().toISOString(), paidBy: operatorId,
    });
    if (!updated) throw new ConflictError('O pedido não está mais aberto');
    await this.recordTablePayment(updated, method, amount, paymentId, true, cashOperator);
    return updated;
  }

  /**
   * Achado crítico da auditoria pré-produção (31/10/2026) — "fechar comanda ainda não
   * implementado no app ... vale desenhar a idempotência certa desde o início, não repetir o
   * mesmo problema do lançamento de item": `clientRequestId` obrigatória (mesmo papel de
   * `operationId` em `addItem`), gerada uma vez por tentativa de fechar e reenviada em qualquer
   * retry (resposta perdida na rede, ou um segundo toque antes do primeiro voltar) — um retry
   * com a MESMA chave reconhece que já fechou e devolve o mesmo pedido, nunca cobra em
   * duplicidade. A escrita de verdade (`closeTableOrder`) é atômica: só UMA chamada concorrente
   * (retry ou um fechamento genuinamente concorrente de outro operador) consegue fechar.
   */
  async closeOrder(
    restaurantId: string,
    orderId: string,
    payments: { method: IOrder['paymentMethod']; amount: number }[],
    operatorId: string,
    clientRequestId: string,
    cashOperator?: CashMovementOperator,
  ) {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.restaurantId !== restaurantId || order.orderType !== 'table') {
      throw new NotFoundError('Pedido de mesa não encontrado');
    }
    if (order.status === 'entregue' || order.status === 'cancelado') {
      if (order.status === 'entregue' && order.tableCloseClientRequestId === clientRequestId) return order;
      throw new NotFoundError('Pedido de mesa aberto não encontrado');
    }

    const remaining = this.balanceDue(order);
    const closingTotal = payments.reduce((sum, payment) => sum + payment.amount, 0);
    // Pedido explícito do usuário — fechar mesa sem itens (aberta por engano/teste) precisa
    // funcionar sem pagamento nenhum; `remaining` já é 0 nesse caso, então só exige pagamentos
    // quando há saldo de fato em aberto. Fora isso, os pagamentos sempre têm que bater com o saldo.
    if (Math.abs(closingTotal - remaining) > 0.01 || (payments.length === 0 && remaining > 0)) {
      throw new BadRequestError(`Os pagamentos devem somar o saldo em aberto de ${remaining.toFixed(2)}`);
    }

    const now = new Date().toISOString();
    // Ids derivados da `clientRequestId` (mesmo papel de `operationId` como `item.id` em
    // `addItem`) — nunca `randomUUID()`, que tornaria um retry indistinguível de um pagamento
    // novo caso a escrita atômica abaixo precisasse ser tentada de novo.
    const tablePayments = payments.map((payment, index) => ({
      id: `${clientRequestId}:${index}`,
      method: payment.method,
      amount: payment.amount,
      paidAt: now,
      paidBy: operatorId,
    }));
    const closed = await this.orderRepository.closeTableOrder(order.id, restaurantId, {
      payments: tablePayments,
      closedAt: now,
      clientRequestId,
      changedBy: operatorId,
    });
    if (!closed) {
      // Perdeu a corrida — outra chamada concorrente fechou primeiro. Se foi a MESMA
      // `clientRequestId` que venceu, ainda é uma repetição segura (ex. a resposta da primeira
      // chamada se perdeu, mas ela teve sucesso); senão, é um conflito de verdade (ex. outro
      // operador fechando a mesma mesa ao mesmo tempo com valores diferentes).
      const latest = await this.orderRepository.findById(order.id);
      if (latest?.status === 'entregue' && latest.tableCloseClientRequestId === clientRequestId) return latest;
      throw new ConflictError('O pedido não está mais aberto');
    }
    for (const payment of tablePayments) {
      await this.recordTablePayment(closed, payment.method, payment.amount, payment.id, false, cashOperator);
    }
    if (order.tableId) await this.tableRepository.releaseFromOrder(order.tableId, restaurantId, order.id);
    // specs/0379 REQ-29 — comanda fechada: o número volta a ficar livre.
    if (order.comandaNumber !== undefined) await this.tableRepository.releaseComanda(restaurantId, order.comandaNumber, order.id);
    // specs/0202-emissao-fiscal-pedidos-mesa REQ-1 — mesmo gatilho fiscal automático que
    // `OrdersController` já dispara em "saiuParaEntrega" pra delivery/retirada, agora também
    // aqui. Pedido explícito do usuário (16/11/2026) — mesma Opção B decidida pra delivery/
    // retirada: ESPERA a emissão terminar (até um teto de 10s) antes de responder, pra tentar ao
    // máximo já sair com a nota emitida/impressa; depois do teto, libera mesmo assim (o serviço
    // nunca lança — ver `FiscalEmissionService` — a emissão continua rodando em background e,
    // se terminar depois, o cupom ainda entra na fila de impressão fiscal normalmente).
    if (this.fiscalEmissionService) {
      const emission = this.fiscalEmissionService.emitForOrder(closed).catch((error) => {
        console.error(`[fiscal-integration] erro inesperado emitindo documento fiscal do pedido de mesa/balcão ${closed.id}:`, error);
      });
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 10_000);
        void emission.finally(() => {
          clearTimeout(timeout);
          resolve();
        });
      });
    }
    // specs/0337 REQ-5 — fechado à mão com o Pix do Mercado Pago ainda pendente: o QR deixa de valer. Fechado pelo
    // próprio aviso de Pix pago (REQ-3), o pagamento já está aprovado e nada acontece.
    if (this.pendingPixCanceller) await this.pendingPixCanceller.cancel(closed);
    return closed;
  }

  private async recordTablePayment(order: IOrder, method: IOrder['paymentMethod'], amount: number, paymentId: string, isPartial = false, operator?: CashMovementOperator) {
    if (!this.cashRegisterService || !(amount > 0)) return;
    try {
      await this.cashRegisterService.addAutomaticEntry({
        restaurantId: order.restaurantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount,
        paymentMethod: method,
        paymentId,
        isPartialPayment: isPartial,
        // specs/0387 REQ-2 — quem recebeu ("Fechar conta"/"Registrar parcial").
        operator,
        ...(order.comandaNumber !== undefined && order.comandaNumber !== null ? { comandaNumber: order.comandaNumber, comandaTable: order.comandaTable } : {}),
      });
    } catch (error) {
      console.error(`[financeiro] erro lançando movimento de caixa do pedido de mesa ${order.id}:`, error);
    }
  }

  /**
   * specs/0214-estorno-sobrepagamento-mesa REQ-3 — ao contrário de `balanceDue` (que usa
   * `Math.max(0, ...)`, nunca negativo, pro resto do sistema — fechamento, limite de consumo),
   * aqui o excedente real importa: se o pedido já tem mais pago do que o novo total valeria,
   * a mudança exige confirmação explícita (REQ-1) antes de aplicar.
   */
  private assertNoUnhandledOverpayment(order: IOrder, newTotal: number, confirmed: boolean): number {
    const paid = (order.tablePayments ?? []).reduce((sum, payment) => sum + payment.amount, 0);
    const excess = paid - newTotal;
    if (excess <= 0.01) return 0;
    if (!confirmed) throw new OverpaymentRequiresConfirmationError(paid, newTotal, excess);
    return excess;
  }

  /** specs/0214-estorno-sobrepagamento-mesa REQ-2 — troco a devolver depois de uma edição
   * confirmada que deixou o pedido sobre-pago. Não-bloqueante: falha no lançamento contábil nunca
   * desfaz a edição, que já foi aplicada. */
  private async tryRefundOverpayment(order: IOrder, excess: number, operator?: CashMovementOperator) {
    if (!this.cashRegisterService) return;
    try {
      await this.cashRegisterService.addPartialRefundEntry({
        restaurantId: order.restaurantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: excess,
        paymentMethod: order.paymentMethod,
        operator,
      });
    } catch (error) {
      console.error(`[financeiro] erro inesperado estornando sobre-pagamento do pedido de mesa ${order.id}:`, error);
    }
  }

  /**
   * specs/0214-estorno-sobrepagamento-mesa REQ-7/REQ-8 — cancela um atendimento de mesa/balcão
   * ainda aberto: libera reservas de estoque, libera a mesa, estorna cada pagamento já registrado
   * (um movimento por `tablePayment`, na mesma forma de pagamento recebida).
   */
  async cancelOrder(restaurantId: string, orderId: string, reason: string | undefined, operatorId: string, cashOperator?: CashMovementOperator) {
    const order = await this.findOpenOrder(restaurantId, orderId);
    // specs/0393 REQ-2 — motivo só é obrigatório quando há item ou pagamento lançado.
    const nothingLaunched = order.items.length === 0 && (order.tablePayments ?? []).length === 0;
    if (!reason?.trim()) {
      if (!nothingLaunched) throw new BadRequestError('Motivo do cancelamento é obrigatório');
      reason = EMPTY_ORDER_CANCEL_REASON;
    }
    // specs/0361 REQ-14 — atômico: cancelar a mesma mesa duas vezes ao mesmo tempo não estorna duas vezes.
    const updated = await this.orderRepository.transitionStatus(order.id, order.status, 'cancelado', operatorId, reason);
    if (!updated) throw new ConflictError('O pedido mudou de situação. Atualize a tela.');
    if (order.items.some((item) => (item.stockReservations?.length ?? 0) > 0)) {
      await this.stockReservationService.releaseOrderReservations(restaurantId, order.id, order.items);
    }
    if (order.tableId) await this.tableRepository.releaseFromOrder(order.tableId, restaurantId, order.id);
    if (order.comandaNumber !== undefined) await this.tableRepository.releaseComanda(restaurantId, order.comandaNumber, order.id);
    for (const payment of order.tablePayments ?? []) {
      await this.tryRefundTablePayment(order, payment.method, payment.amount, payment.id, cashOperator);
    }
    // specs/0337 REQ-4/REQ-5 — balcão aguardando o Pix do Mercado Pago: cancela a cobrança (QR deixa de valer).
    if (this.pendingPixCanceller) await this.pendingPixCanceller.cancel(order);
    return updated;
  }

  /** specs/0214-estorno-sobrepagamento-mesa REQ-8 — mesmo raciocínio não-bloqueante de
   * `tryRefundOverpayment`, um por pagamento já recebido (`tablePayments`), não o excedente
   * agregado (aqui o pedido inteiro foi cancelado, o valor certo a estornar é o que foi pago). */
  private async tryRefundTablePayment(order: IOrder, method: IOrder['paymentMethod'], amount: number, paymentId: string, operator?: CashMovementOperator) {
    if (!this.cashRegisterService || !(amount > 0)) return;
    try {
      await this.cashRegisterService.addPartialRefundEntry({
        restaurantId: order.restaurantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount,
        paymentMethod: method,
        paymentId,
        operator,
      });
    } catch (error) {
      console.error(`[financeiro] erro inesperado estornando pagamento do pedido de mesa cancelado ${order.id}:`, error);
    }
  }

  async transferOrder(restaurantId: string, orderId: string, targetTableId: string) {
    const order = await this.findOpenOrder(restaurantId, orderId);
    if (!order.tableId) throw new BadRequestError('Pedido de balcão não pode ser transferido');
    const target = await this.tableRepository.findById(targetTableId, restaurantId);
    if (!target) throw new NotFoundError('Mesa de destino não encontrada');
    if (target.activeOrderId || await this.orderRepository.findActiveTableOrder(restaurantId, target.id)) throw new ConflictError('Mesa de destino já está ocupada');
    if (!(await this.tableRepository.claimForOrder(target.id, restaurantId, order.id))) throw new ConflictError('Mesa de destino já está ocupada');
    const updated = await this.orderRepository.updateTableOrder(order.id, restaurantId, { tableId: target.id, tableName: target.name });
    if (!updated) {
      await this.tableRepository.releaseFromOrder(target.id, restaurantId, order.id);
      throw new ConflictError('O pedido não está mais aberto');
    }
    await this.tableRepository.releaseFromOrder(order.tableId, restaurantId, order.id);
    return updated;
  }

  async mergeOrders(restaurantId: string, sourceOrderId: string, targetOrderId: string) {
    if (sourceOrderId === targetOrderId) throw new BadRequestError('Selecione pedidos de mesas diferentes');
    const source = await this.findOpenOrder(restaurantId, sourceOrderId);
    const target = await this.findOpenOrder(restaurantId, targetOrderId);
    if (!source.tableId || !target.tableId) throw new BadRequestError('Balcão não pode ser unido a uma mesa');

    const items = [...target.items, ...source.items];
    const tablePayments = [...(target.tablePayments ?? []), ...(source.tablePayments ?? [])];
    const updatedTarget = await this.orderRepository.updateTableOrder(target.id, restaurantId, {
      items,
      tablePayments,
      subtotal: target.subtotal + source.subtotal,
      serviceChargeAmount: (target.serviceChargeAmount ?? 0) + (source.serviceChargeAmount ?? 0),
      coverCharge: (target.coverCharge ?? 0) + (source.coverCharge ?? 0),
      discount: target.discount + source.discount,
      total: target.total + source.total,
    });
    if (!updatedTarget) throw new ConflictError('Pedido de destino não está mais aberto');
    await this.orderRepository.updateTableOrder(source.id, restaurantId, {
      tableClosedAt: new Date().toISOString(),
      tableMergedIntoOrderId: target.id,
    });
    await this.orderRepository.transitionStatus(source.id, source.status, 'cancelado', restaurantId, `Unido ao pedido ${target.orderNumber}`);
    await this.tableRepository.releaseFromOrder(source.tableId, restaurantId, source.id);
    return updatedTarget;
  }

  /** Cria o pedido de mesa/balcão/comanda já confirmado (garçom validado), sem prender mesa nem comanda. */
  private async createTableOrder(
    restaurantId: string,
    input: { tableId?: string; tableName: string; comandaNumber?: number; origin?: 'web' | 'comanda'; waiterId?: string | null },
  ): Promise<IOrder> {
    // specs/0137-papeis-garcom-motoboy REQ-7 — `waiterId` agora é o id de um `RestaurantOperator`
    // com papel `garcom`, não mais de um `TableWaiter` cadastral.
    // specs/0249 U30 — quem abre a mesa com o papel Garçom fica atribuído a ela automaticamente
    // quando nenhum garçom foi escolhido; escolher outro garçom continua valendo (editável). O
    // operador vem da sessão (`actor`), não do cliente.
    const waiterId = input.waiterId;
    const waiterOperator = waiterId ? await this.restaurantOperatorRepository.findById(waiterId) : null;
    if (
      waiterId &&
      (!waiterOperator || waiterOperator.restaurantId !== restaurantId || waiterOperator.role !== 'garcom' || !waiterOperator.isActive)
    ) {
      throw new NotFoundError('Garçom ativo não encontrado');
    }

    const customerId = await this.ensureCounterCustomer(restaurantId);
    const order = await this.orderRepository.create({
      customerId,
      restaurantId,
      items: [],
      orderType: 'table',
      subtotal: 0,
      deliveryFee: 0,
      discount: 0,
      total: 0,
      paymentMethod: 'cash',
      initialStatus: 'confirmado',
      tableId: input.tableId,
      tableName: input.tableName,
      comandaNumber: input.comandaNumber,
      // specs/0199-painel-pedidos-por-periodo AC-4.
      source: input.origin === 'comanda' ? 'comanda' : undefined,
      // (ajuste, pedido explícito do usuário) — `name || email`, mesmo padrão de `deliveryMotoboy`
      // em `OrdersController` e da listagem de `waiters` acima.
      tableWaiter: waiterOperator ? { id: waiterOperator.id, name: waiterOperator.name || waiterOperator.email } : undefined,
      // Pedido explícito do usuário — checkbox "Taxa de serviço" deve começar desmarcado; 10%
      // continua sendo o valor sugerido no formulário quando o operador marca a opção (web).
      serviceChargePercent: 0,
      serviceChargeAmount: 0,
      coverCharge: 0,
      tablePayments: [],
    });
    return order;
  }

  private async findOpenOrder(restaurantId: string, orderId: string) {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.restaurantId !== restaurantId || order.orderType !== 'table' || ['entregue', 'cancelado'].includes(order.status)) {
      throw new NotFoundError('Pedido de mesa aberto não encontrado');
    }
    return order;
  }

  private async ensureCounterCustomer(restaurantId: string) {
    const id = `table-customer-${restaurantId}`;
    const current = await this.customerRepository.findById(id);
    if (current) return current.id;
    const customer = await this.customerRepository.upsertProfile(id, {
      name: 'Cliente balcão',
      email: `balcao-${restaurantId}@anonymous.mobbs-delivery.local`,
    });
    return customer.id;
  }

  private balanceDue(order: IOrder) {
    return Math.max(0, order.total - (order.tablePayments ?? []).reduce((sum, payment) => sum + payment.amount, 0));
  }
}
