import { IOrder, PaymentMethod } from '../../../orders/domain/entities/order.entity';
import { IOrderRepository } from '../../../orders/domain/repositories/order.repository.interface';
import { isPaidBeforeDelivery } from '../../../orders/domain/is-paid-before-delivery';
import { getRestaurantLocalTime, minutesSinceMidnight } from '../../../restaurants/domain/is-restaurant-open-now';
import { IRestaurant } from '../../../restaurants/domain/entities/restaurant.entity';
import { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import { ICashMovementEntry } from '../../domain/entities/cash-register.entity';
import { ICashRegisterRepository } from '../../domain/repositories/cash-register.repository.interface';
import { cashRegisterDate, cashRegisterPeriodEnd, nextAutoCloseAt } from '../../domain/cash-register-date';
import { CashRegisterCloseBlockersResponse, classifyOpenTables, describeCloseBlockers } from '../../domain/cash-register-close-blockers';
import { recordSystemAudit } from '../../../audit-log/domain/audit-recorder';
import {
  AutomaticCashEntryInput,
  CashBalanceByPaymentMethod,
  CashClosingSummary,
  ICashRegisterService,
} from '../../domain/services/i-cash-register.service';

// specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-10 — mesmo enum de
// `Order.paymentMethod`/`Payment.method`.
const ALL_PAYMENT_METHODS: PaymentMethod[] = ['creditCard', 'creditCardOnline', 'debitCard', 'pix', 'cash'];

const PAYMENT_LABEL: Record<string, string> = {
  cash: 'Dinheiro',
  pix: 'Pix',
  creditCard: 'Cartão de Crédito Maquininha',
  creditCardOnline: 'Cartão (online)',
  debitCard: 'Cartão de Débito Maquininha',
};

/** specs/0276 REQ-3 — pedido de plataforma pago online: o repasse vem da plataforma, não de um cartão do caixa. */
const PLATFORM_ONLINE_LABEL: Record<string, string> = {
  '99food': '99Food (online)',
  ifood: 'iFood (online)',
  keeta: 'Keeta (online)',
  rappi: 'Rappi (online)',
};

function methodLabelFor(input: Pick<AutomaticCashEntryInput, 'paymentMethod' | 'source'>): string {
  if (input.paymentMethod === 'creditCardOnline' && input.source && PLATFORM_ONLINE_LABEL[input.source]) {
    return PLATFORM_ONLINE_LABEL[input.source];
  }
  return PAYMENT_LABEL[input.paymentMethod] ?? input.paymentMethod;
}

/** specs/0276 REQ-2 — quanto olhar pra trás, no máximo, atrás de venda paga sem caixa aberto. */
const CATCH_UP_LOOKBACK_MS = 7 * 86_400_000;

/** Descrição do estorno de uma venda inteira — diferente do troco parcial de mesa. */
const SALE_REVERSAL_PREFIX = 'Estorno - Venda #';

// Identifica apenas a abertura automática; fechamento exige um operador.
const AUTOMATIC_ACTOR = 'automatico';

/** QA B17 (specs/0118 REQ-15) — quando o pedido chegou ao status (entregue: a última vez; confirmado: a primeira). */
function statusChangedAt(order: IOrder, status: IOrder['status'], which: 'first' | 'last'): Date | undefined {
  const entries = (order.statusHistory ?? []).filter((entry) => entry.status === status);
  const entry = which === 'first' ? entries[0] : entries[entries.length - 1];
  return entry ? new Date(entry.changedAt) : undefined;
}

function zeroBalanceByPaymentMethod(): Record<PaymentMethod, number> {
  return Object.fromEntries(ALL_PAYMENT_METHODS.map((method) => [method, 0])) as Record<PaymentMethod, number>;
}

/**
 * specs/0014-financeiro REQ-5 — chamado pelo `OrdersController` ao marcar um pedido como
 * entregue/retirado (`docs/architecture/data-model.md`, único status que cobre os dois casos).
 * Regra completa fica **aqui** (não no controller de orders): qualquer forma de pagamento lança
 * uma entrada, e só se houver sessão de caixa aberta (nunca força abertura). Pedido de mesa entra
 * por pagamento (`paymentId`), delivery/retirada entra uma vez ao ser marcado como entregue.
 *
 * specs/0118-controle-caixa-automatico-redes-sociais — ganhou `ensureAutomaticSchedule` (REQ-3/
 * REQ-4/REQ-6, chamado pelo `CashRegisterController` no início de toda rota que lê/muda o caixa)
 * e `getBalanceByPaymentMethod`/`getClosingSummary` (REQ-9/REQ-10), por isso agora depende também
 * de `IRestaurantRepository` (ler `cashRegisterMode`/`businessHours`) e `IOrderRepository` (somar
 * vendas por forma de pagamento) — nenhum dos dois cruza pra dentro do `i-cash-register.service.ts`
 * (domínio), só esta implementação de infra.
 */
export class CashRegisterService implements ICashRegisterService {
  constructor(
    private readonly cashRegisterRepository: ICashRegisterRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly orderRepository: IOrderRepository,
  ) {}

  /**
   * Pedido explícito do usuário (follow-up, achado real 06/11/2026) — antes recusava lançar
   * quando não existia NENHUMA sessão aberta (ex. operador em modo manual esqueceu de abrir o
   * caixa): a venda em si seguia normal (mesa, PDV, delivery/retirada não dependem do caixa pra
   * funcionar), só o lançamento em si sumia, sem erro, sem aviso, pra sempre — nem reabrir
   * resgatava, porque nunca existiu sessão nenhuma pra reabrir. Agora:
   *
   * 1. Existe sessão aberta (de hoje ou pendente de antes) → lança nela, igual sempre
   *    (`cashRegisterPeriodEnd` cuida do período, sem teto de meia-noite).
   * 2. Não existe nenhuma aberta, mas já existe uma sessão de HOJE (ela só pode estar fechada,
   *    senão cairia no caso 1) → lança nela mesmo assim, só que depois do `closedAt` dela.
   *    `getCalculatedBalance`/`getClosingSummary` excluem automaticamente todo lançamento
   *    posterior ao fechamento da conferência já feita (saldo calculado/diferença continuam
   *    congelados como estavam na hora do fechamento) — e expõem esses lançamentos tardios à
   *    parte (`CashClosingSummary.lateMovements`), bem visíveis, nunca escondidos. Lançamento
   *    MANUAL continua proibido nesse caso (`CashRegisterController`, endpoint de movements) —
   *    só a venda automática passa por aqui.
   * 3. Não existe nenhuma sessão de hoje — abre uma nova, saldo inicial R$0,00, marcada
   *    "aberta automaticamente" (mesmo padrão/rótulo já usado por `ensureAutomaticSchedule`),
   *    pra nunca deixar a primeira venda do dia sem caixa pra entrar.
   */
  async addAutomaticEntry(input: AutomaticCashEntryInput): Promise<void> {
    if (!(input.amount > 0)) return;
    await this.ensureAutomaticSchedule(input.restaurantId);
    const openSession = await this.findOpenSessionForEntry(input.restaurantId);
    if (openSession) {
      await this.recordAutomaticEntry(openSession.id, input);
      return;
    }
    const latestClosedToday = await this.findLatestClosedSessionToday(input.restaurantId);
    if (latestClosedToday) {
      await this.recordAutomaticEntry(latestClosedToday.id, input);
      return;
    }
    const session = await this.openSessionForFirstSale(input.restaurantId);
    if (!session) return;
    await this.recordAutomaticEntry(session.id, input);
  }

  /**
   * specs/0213-caixa-pix-na-confirmacao REQ-3/REQ-4 — mesma busca/abertura de sessão de
   * `addAutomaticEntry` acima (mesmo raciocínio: o estorno nunca pode ficar sem caixa pra
   * entrar, mesmo que a sessão que lançou a entrada original já tenha fechado — cai como
   * lançamento tardio, igual qualquer outro movimento depois do fechamento).
   */
  async addAutomaticReversalEntry(input: AutomaticCashEntryInput): Promise<void> {
    if (!(input.amount > 0)) return;
    await this.ensureAutomaticSchedule(input.restaurantId);
    const openSession = await this.findOpenSessionForEntry(input.restaurantId);
    if (openSession) {
      await this.recordAutomaticReversalEntry(openSession.id, input);
      return;
    }
    const latestClosedToday = await this.findLatestClosedSessionToday(input.restaurantId);
    if (latestClosedToday) {
      await this.recordAutomaticReversalEntry(latestClosedToday.id, input);
      return;
    }
    const session = await this.openSessionForFirstSale(input.restaurantId);
    if (!session) return;
    await this.recordAutomaticReversalEntry(session.id, input);
  }

  private async recordAutomaticReversalEntry(sessionId: string, input: AutomaticCashEntryInput): Promise<void> {
    // specs/0226 T023 — em qualquer sessão: o "Já devolvi" pode vir dias depois do cancelamento.
    const movements = await this.cashRegisterRepository.listMovementsByOrder(input.orderId);
    const alreadyReversed = movements.some((movement) => movement.type === 'saida');
    if (alreadyReversed) return;

    const methodLabel = methodLabelFor(input);
    await this.cashRegisterRepository.addMovement(sessionId, {
      type: 'saida',
      amount: input.amount,
      description: `${SALE_REVERSAL_PREFIX}${input.orderNumber} (${methodLabel})`,
      orderId: input.orderId,
      paymentMethod: input.paymentMethod,
      operator: input.operator,
    });
  }

  /**
   * specs/0214-estorno-sobrepagamento-mesa REQ-2/REQ-8 — troco/estorno parcial de uma comanda de
   * mesa/balcão, DIFERENTE de `addAutomaticReversalEntry` acima: aquele é pro cancelamento
   * INTEIRO de um pedido (dedup única por `orderId`, nunca repete); este pode acontecer mais de
   * uma vez no mesmo pedido (cada edição que gera excedente, ou cada pagamento estornado num
   * cancelamento com mais de um `tablePayment`, é um evento novo) — por isso SEM dedup, confiando
   * em quem chama (`TableOrderService`) pra nunca chamar duas vezes pelo mesmo evento. Mesma
   * busca/abertura de sessão de `addAutomaticEntry` (nunca fica sem caixa pra entrar, mesmo numa
   * sessão já fechada — cai como lançamento tardio, igual qualquer outro).
   */
  async addPartialRefundEntry(input: AutomaticCashEntryInput): Promise<void> {
    if (!(input.amount > 0)) return;
    await this.ensureAutomaticSchedule(input.restaurantId);
    const openSession = await this.findOpenSessionForEntry(input.restaurantId);
    if (openSession) {
      await this.recordPartialRefundEntry(openSession.id, input);
      return;
    }
    const latestClosedToday = await this.findLatestClosedSessionToday(input.restaurantId);
    if (latestClosedToday) {
      await this.recordPartialRefundEntry(latestClosedToday.id, input);
      return;
    }
    const session = await this.openSessionForFirstSale(input.restaurantId);
    if (!session) return;
    await this.recordPartialRefundEntry(session.id, input);
  }

  /**
   * specs/0219-multiplas-sessoes-caixa-por-dia — com múltiplas sessões por dia, o fallback de
   * lançamento tardio (nenhuma sessão aberta agora) passa a ser "a última sessão FECHADA de
   * hoje" (a mais recente), em vez de "a sessão de hoje" no singular — decisão explícita do
   * usuário (21/11/2026): o lançamento pertence ao turno em que o evento realmente aconteceu.
   */
  private async findLatestClosedSessionToday(restaurantId: string) {
    const todayClosedSessions = await this.cashRegisterRepository.findClosedSessionsForDate(restaurantId, cashRegisterDate());
    return todayClosedSessions[todayClosedSessions.length - 1];
  }

  private async recordPartialRefundEntry(sessionId: string, input: AutomaticCashEntryInput): Promise<void> {
    const methodLabel = PAYMENT_LABEL[input.paymentMethod] ?? input.paymentMethod;
    await this.cashRegisterRepository.addMovement(sessionId, {
      type: 'saida',
      amount: input.amount,
      description: `Troco a devolver - Mesa/balcão #${input.orderNumber} (${methodLabel})`,
      orderId: input.orderId,
      paymentMethod: input.paymentMethod,
      operator: input.operator,
      paymentId: input.paymentId,
    });
  }

  /**
   * QA B17 (04/12/2026, specs/0118 REQ-14) — o caixa aberto, de hoje OU de uma data anterior ainda sem fechamento (regra
   * de 06/11: enquanto está aberto, tudo pertence a ele). Antes só o de hoje era procurado: com o de ontem aberto, a
   * venda tentava abrir o de hoje, era bloqueada pelo pendente e o lançamento sumia (só voltava pela reconstrução).
   */
  private async findOpenSessionForEntry(restaurantId: string) {
    const today = await this.cashRegisterRepository.findOpenSessionByRestaurant(restaurantId);
    if (today) return today;
    const pending = await this.cashRegisterRepository.findPendingSessions(restaurantId);
    return pending[pending.length - 1] ?? null;
  }

  private async openSessionForFirstSale(restaurantId: string): Promise<{ id: string } | null> {
    // specs/0342 REQ-1 — mesma regra da abertura automática: começa com o fundo de troco padrão da loja.
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    try {
      return await this.cashRegisterRepository.open(restaurantId, restaurant?.cashRegisterDefaultOpeningBalance ?? 0, AUTOMATIC_ACTOR, true);
    } catch (error) {
      // Corrida: duas vendas chegaram juntas e a outra já abriu uma sessão (specs/0219 — o
      // conflito agora é sobre "existe sessão aberta", não mais sobre "existe sessão desta
      // data", então a recuperação busca a sessão aberta, não a de hoje no singular).
      const existing = await this.cashRegisterRepository.findOpenSessionByRestaurant(restaurantId);
      if (existing) return existing;
      throw error;
    }
  }

  private async recordAutomaticEntry(sessionId: string, input: AutomaticCashEntryInput, occurredAt?: Date): Promise<void> {
    const movements = await this.cashRegisterRepository.listMovements(sessionId);
    const alreadyRecorded = input.paymentId
      ? movements.some((movement) => movement.paymentId === input.paymentId || (movement.orderId === input.orderId && !movement.paymentId))
      : movements.some((movement) => movement.orderId === input.orderId && !movement.paymentId);
    if (alreadyRecorded) return;

    const methodLabel = methodLabelFor(input);
    await this.cashRegisterRepository.addMovement(sessionId, {
      type: 'entrada',
      amount: input.amount,
      description: input.paymentId
        ? tablePaymentDescription(input, methodLabel)
        : `Venda #${input.orderNumber} (${methodLabel})`,
      orderId: input.orderId,
      paymentMethod: input.paymentMethod,
      operator: input.operator,
      paymentId: input.paymentId,
      createdAt: occurredAt,
    });
  }

  async syncOpenSession(restaurantId: string, sessionId?: string): Promise<void> {
    const session = sessionId
      ? await this.cashRegisterRepository.findById(sessionId)
      : await this.cashRegisterRepository.findOpenSessionByRestaurant(restaurantId);
    if (!session || session.restaurantId !== restaurantId || session.status !== 'aberto') return;

    const from = new Date(session.openedAt);
    const to = cashRegisterPeriodEnd(session);
    const orders = await this.orderRepository.findReceivedSalesBetween(restaurantId, from, to);
    for (const order of orders) {
      if (order.orderType === 'table') {
        for (const payment of order.tablePayments ?? []) {
          const paidAt = new Date(payment.paidAt);
          if (paidAt < from || paidAt >= to) continue;
          // QA B17 (specs/0118 REQ-15) — reconstruído com o horário do pagamento, não o da tela aberta.
          await this.recordAutomaticEntry(session.id, {
            restaurantId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            amount: payment.amount,
            paymentMethod: payment.method,
            paymentId: payment.id,
            ...(order.comandaNumber !== undefined && order.comandaNumber !== null ? { comandaNumber: order.comandaNumber, comandaTable: order.comandaTable } : {}),
          }, paidAt);
        }
        continue;
      }
      // specs/0213-caixa-pix-na-confirmacao REQ-7 — Pix não entra mais aqui (gatilho é
      // "confirmado", tratado no loop abaixo); as demais formas continuam por "entregue".
      if (order.status !== 'entregue' || isPaidBeforeDelivery(order)) continue; // specs/0234: + cartão online do app
      await this.recordAutomaticEntry(session.id, {
        restaurantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: order.total,
        paymentMethod: order.paymentMethod,
        source: order.source,
      }, statusChangedAt(order, 'entregue', 'last'));
    }

    // specs/0213-caixa-pix-na-confirmacao REQ-7 — recria a entrada automática de pedidos Pix que
    // passaram por "confirmado" dentro do período desta sessão. Pedido já cancelado depois de
    // confirmado fica de fora por simplicidade (limitação conhecida, documentada em `plan.md`):
    // o par entrada+estorno já deveria existir de quando o cancelamento aconteceu ao vivo; esta
    // reconstrução cobre só a entrada "solta" de um pedido ainda em andamento ou já entregue.
    const paidBeforeDeliveryOrders = await this.orderRepository.findPaidBeforeDeliverySalesBetween(restaurantId, from, to);
    for (const order of paidBeforeDeliveryOrders) {
      if (order.status === 'cancelado') continue;
      await this.recordAutomaticEntry(session.id, {
        restaurantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: order.total,
        paymentMethod: order.paymentMethod,
        source: order.source,
      }, statusChangedAt(order, 'confirmado', 'first'));
    }

    await this.catchUpSalesWithoutSession(session, from);
  }

  /**
   * specs/0276 REQ-2 — achado real (Pastelaria hml, 10/12/2026): pedido Pix confirmado quando não havia
   * nenhum caixa aberto (entre o fechamento de um caixa e a abertura do próximo) ficava fora de TODOS os
   * caixas — a reconstrução acima só olha o período da própria sessão. Agora o próximo caixa que abre
   * recebe essas vendas pagas antes da entrega (Pix / cartão online do app) confirmadas no intervalo
   * desde o fim do caixa anterior (no máximo 7 dias), desde que ainda não tenham lançamento em nenhum
   * caixa. Entram com o horário da abertura desta sessão (nunca antes dela, senão a tela as trataria
   * como fora do período).
   */
  private async catchUpSalesWithoutSession(session: { id: string; restaurantId: string }, openedAt: Date): Promise<void> {
    const lookbackStart = new Date(openedAt.getTime() - CATCH_UP_LOOKBACK_MS);
    const previous = (await this.cashRegisterRepository.findClosedSessionsBetween(session.restaurantId, lookbackStart, openedAt))
      .filter((closed) => closed.id !== session.id)
      .pop();
    const gapStart = previous ? cashRegisterPeriodEnd(previous) : lookbackStart;
    if (gapStart.getTime() >= openedAt.getTime()) return;

    const orders = await this.orderRepository.findPaidBeforeDeliverySalesBetween(session.restaurantId, gapStart, openedAt);
    for (const order of orders) {
      if (order.status === 'cancelado') continue;
      const confirmedAt = statusChangedAt(order, 'confirmado', 'first');
      if (!confirmedAt || confirmedAt < gapStart || confirmedAt >= openedAt) continue;
      const existing = await this.cashRegisterRepository.listMovementsByOrder(order.id);
      if (existing.length > 0) continue;
      await this.recordAutomaticEntry(session.id, {
        restaurantId: session.restaurantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: order.total,
        paymentMethod: order.paymentMethod,
        source: order.source,
      }, openedAt);
    }
  }

  /** 0176: abre a data atual sem fechar pendências ou reabrir uma data já conferida. */
  async ensureAutomaticSchedule(restaurantId: string, now: Date = new Date()): Promise<void> {
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    if (!restaurant || restaurant.cashRegisterMode !== 'automatic') return;

    const { dayOfWeek, minutes } = getRestaurantLocalTime(now);
    const todayHours = restaurant.businessHours.find((day) => day.dayOfWeek === dayOfWeek);
    const previousDay = getRestaurantLocalTime(new Date(now.getTime() - 86_400_000)).dayOfWeek;
    const previousHours = restaurant.businessHours.find((day) => day.dayOfWeek === previousDay);
    const withinToday = todayHours && !todayHours.isClosed && todayHours.openTime && todayHours.closeTime
      && minutes >= minutesSinceMidnight(todayHours.openTime)
      && (minutesSinceMidnight(todayHours.closeTime) <= minutesSinceMidnight(todayHours.openTime)
        || minutes < minutesSinceMidnight(todayHours.closeTime));
    const withinPreviousNight = previousHours && !previousHours.isClosed && previousHours.openTime && previousHours.closeTime
      && minutesSinceMidnight(previousHours.closeTime) <= minutesSinceMidnight(previousHours.openTime)
      && minutes < minutesSinceMidnight(previousHours.closeTime);
    if (!withinToday && !withinPreviousNight) return;
    const session = await this.cashRegisterRepository.findSessionByDate(restaurantId, cashRegisterDate(now));
    if (!session) {
      // Ajuste explícito do usuário (02/11/2026) — nunca abre a data atual (nem automático, nem
      // manual) enquanto uma data anterior segue aberta sem fechamento; checa ANTES de chamar
      // `open()` pra nunca propagar o `ConflictError` do repositório daqui (essa função roda em
      // toda leitura de `GET .../open`, nunca pode quebrar a página só por haver pendência —
      // `pendingSessions`, já devolvido nessa mesma resposta, é quem avisa o operador).
      const hasStuckOpenSession = (await this.cashRegisterRepository.findPendingSessions(restaurantId)).length > 0;
      if (hasStuckOpenSession) return;
      try {
        // specs/0342 REQ-1 — abre com o fundo de troco padrão da loja (0 quando não configurado).
        await this.cashRegisterRepository.open(restaurantId, restaurant.cashRegisterDefaultOpeningBalance ?? 0, AUTOMATIC_ACTOR, true, now);
      } catch (error) {
        // Outra requisição pode ter aberto o mesmo caixa enquanto consultávamos.
        if (!(await this.cashRegisterRepository.findSessionByDate(restaurantId, cashRegisterDate(now)))) throw error;
      }
      return;
    }

    // Fechamento reativo (igual abertura acima) nunca acontece aqui — ver
    // `closeDueAutomaticSessions` abaixo (specs/0216), chamada por um worker periódico
    // (`cash-register-auto-close-worker.ts`), não por esta checagem reativa. Fechamento
    // automático é tipicamente de madrugada (default 04:00); um mecanismo reativo deixaria a
    // sessão presa até alguém abrir a tela de manhã, nem sempre batendo com o horário
    // configurado — diferente da abertura, que já tem um gatilho natural (primeiro acesso do
    // dia).
  }

  /**
   * specs/0216-fechamento-automatico-caixa REQ-3/REQ-5/REQ-6/REQ-7 — chamada pelo worker
   * periódico `cash-register-auto-close-worker.ts`, nunca por uma rota HTTP. Cada restaurante
   * falha isoladamente (mesmo raciocínio de `IFoodPollingWorker.run`): um erro num restaurante
   * nunca impede o fechamento dos demais.
   */
  async closeDueAutomaticSessions(now: Date = new Date()): Promise<void> {
    const restaurants = await this.restaurantRepository.listAll();
    const due = restaurants.filter((restaurant) => restaurant.cashRegisterAutoCloseMode === 'automatic');
    for (const restaurant of due) {
      try {
        await this.closeDueAutomaticSessionForRestaurant(restaurant, now);
      } catch (error) {
        console.error(`[financeiro] erro inesperado no fechamento automático de caixa do restaurante ${restaurant.id}:`, error);
      }
    }
  }

  /**
   * Achado real de produção (21/11/2026) — usava `findOpenSessionByRestaurant` (escopado à data
   * de HOJE); uma sessão deixada aberta de um dia anterior (ninguém acessou nenhuma tela do
   * caixa pra disparar a abertura reativa do dia seguinte) nunca aparecia nessa busca —
   * "hoje" nunca bate com a `businessDate` de uma sessão presa, então o worker rodava a cada 5min
   * sem achar nada pra fechar, pra sempre, sem erro nenhum. `findPendingSessions` busca por
   * `status: 'aberto'` puro, qualquer data (a invariante de "só 1 sessão aberta por vez" garante
   * no máximo 1 resultado) — enxerga a sessão travada de verdade.
   */
  private async closeDueAutomaticSessionForRestaurant(restaurant: IRestaurant, now: Date): Promise<void> {
    const session = (await this.cashRegisterRepository.findPendingSessions(restaurant.id))[0];
    if (!session) return;
    // REQ-6 — uma sessão que o dono reabriu manualmente (`reopenedAt`) fica fora do fechamento
    // automático: reabrir é um sinal explícito de "quero fazer a conferência física eu mesmo
    // agora", e fechar de novo sozinha no próximo tick (minutos depois) tiraria exatamente a
    // chance que REQ-6 promete. Essa sessão só volta a fechar por ação manual do dono.
    if (session.reopenedAt) return;

    // specs/0216 T009 — fecha quando chega o PRIMEIRO horário configurado DEPOIS da abertura da
    // sessão. Antes comparava só "hora atual >= horário" pra sessão de hoje: com o default 04:00
    // (madrugada, REQ-2), toda sessão aberta de dia já estava "vencida" e fechava no tick seguinte
    // do worker (achado real: 09:23 → 09:26 e 15:32 → 15:33); e a de ontem fechava à meia-noite
    // (troca de data), não às 04:00. Sessão esquecida há dias continua fechando no próximo tick
    // (o horário dela já passou faz tempo).
    const closeTime = restaurant.cashRegisterAutoCloseTime || '04:00';
    if (now.getTime() < nextAutoCloseAt(new Date(session.openedAt), closeTime).getTime()) return;

    // specs/0380 REQ-8/REQ-9 — com a trava ligada (padrão), espera até não haver mesa, balcão nem comanda aberta;
    // tenta de novo a cada ciclo do worker. Registra o motivo só na primeira vez por sessão.
    if (restaurant.cashRegisterBlockOpenTables !== false) {
      const blockers = classifyOpenTables(await this.orderRepository.findActiveByRestaurant(restaurant.id));
      if (blockers.total > 0) {
        const summary = describeCloseBlockers(blockers);
        if (await this.cashRegisterRepository.markAutoCloseBlocked(session.id, summary, now)) {
          console.warn(`[financeiro] fechamento automático do caixa ${session.id} (restaurante ${restaurant.id}) adiado: ${summary}`);
          recordSystemAudit(restaurant.id, {
            area: 'caixa',
            action: 'cash_register.auto_close_blocked',
            description: `Fechamento automático do caixa adiado: ${summary}`,
            target: { type: 'cash_register_session', id: session.id, label: `Caixa de ${session.businessDate ?? cashRegisterDate(new Date(session.openedAt))}` },
          });
        }
        return;
      }
    }

    // QA B08 — sem contagem física, o "contado" é o próprio dinheiro esperado (diferença zero).
    const expectedCash = await this.cashRegisterRepository.getExpectedCash(session.id);
    await this.cashRegisterRepository.close(session.id, expectedCash, AUTOMATIC_ACTOR, true);
  }

  /** specs/0380 REQ-3 — mesas, balcão e comandas abertos da loja (qualquer data, D1) e a trava (padrão ligada). */
  async getCloseBlockers(restaurantId: string): Promise<CashRegisterCloseBlockersResponse> {
    const [restaurant, orders] = await Promise.all([
      this.restaurantRepository.findById(restaurantId),
      this.orderRepository.findActiveByRestaurant(restaurantId),
    ]);
    return { ...classifyOpenTables(orders), blockEnabled: restaurant?.cashRegisterBlockOpenTables !== false };
  }

  async getBalanceByPaymentMethod(sessionId: string): Promise<CashBalanceByPaymentMethod> {
    return (await this.getClosingSummary(sessionId)).balanceByPaymentMethod;
  }

  /**
   * REQ-9 — delivery/retirada entram pelo total ao serem entregues no período da sessão. Mesa e
   * balcão entram por cada `tablePayment` recebido no período (a forma real do pagamento, não o
   * `paymentMethod` único do pedido). Movimento automático (com `orderId`) não é somado de novo:
   * o pedido ou o pagamento já entrou acima. Movimento manual (sem `orderId`) ajusta o dinheiro.
   */
  async getClosingSummary(sessionId: string): Promise<CashClosingSummary> {
    const session = await this.cashRegisterRepository.findById(sessionId);
    if (!session) {
      throw new Error(`Sessão de caixa ${sessionId} não encontrada`);
    }

    const periodEnd = cashRegisterPeriodEnd(session);
    const orders = await this.orderRepository.findReceivedSalesBetween(session.restaurantId, new Date(session.openedAt), periodEnd);

    const salesByPaymentMethod = zeroBalanceByPaymentMethod();
    let totalSales = 0;
    // (achado real, pedido explícito do usuário) — mesmo recorte mesa/balcão vs. delivery/
    // retirada já exposto em "Movimento do dia", calculado aqui em cima do mesmo `orders` já
    // buscado acima, sem round-trip extra ao banco. specs/0276 REQ-2 — `countedOrderIds` evita somar
    // de novo, pelo lançamento, um pedido já contado aqui.
    let tableSales = 0;
    let deliverySales = 0;
    const countedOrderIds = new Set<string>();
    for (const order of orders) {
      if (order.orderType === 'table') {
        for (const payment of order.tablePayments ?? []) {
          const paidAt = new Date(payment.paidAt);
          if (paidAt < new Date(session.openedAt) || paidAt >= periodEnd) continue;
          const method = payment.method as PaymentMethod;
          tableSales += payment.amount;
          if (!(method in salesByPaymentMethod)) continue;
          salesByPaymentMethod[method] += payment.amount;
          totalSales += payment.amount;
        }
        continue;
      }
      // specs/0213-caixa-pix-na-confirmacao REQ-6 — Pix some daqui (fica por conta do loop
      // abaixo, que conta pelo momento de "confirmado", não de "entregue").
      if (order.status !== 'entregue' || isPaidBeforeDelivery(order)) continue; // specs/0234: + cartão online do app
      salesByPaymentMethod[order.paymentMethod] += order.total;
      totalSales += order.total;
      deliverySales += order.total;
      countedOrderIds.add(order.id);
    }

    // specs/0213-caixa-pix-na-confirmacao REQ-6 — pedidos Pix contam pelo momento em que
    // passaram por "confirmado" dentro do período (onde o lançamento automático de REQ-1
    // acontece), independente do status atual. Cancelado depois de confirmado soma zero (entrada
    // + estorno se cancelam no ledger real — ambos os movimentos têm `orderId`, então nenhum dos
    // dois é somado de novo no loop de movimentos manuais logo abaixo; não somar aqui mantém o
    // total batendo com o ledger).
    const paidBeforeDeliveryOrders = await this.orderRepository.findPaidBeforeDeliverySalesBetween(
      session.restaurantId,
      new Date(session.openedAt),
      periodEnd,
    );
    for (const order of paidBeforeDeliveryOrders) {
      countedOrderIds.add(order.id);
      if (order.status === 'cancelado') continue;
      salesByPaymentMethod[order.paymentMethod] += order.total; // specs/0234: Pix ou cartão online
      totalSales += order.total;
      deliverySales += order.total;
    }

    const movements = await this.cashRegisterRepository.listMovements(sessionId);
    const reconciled = movements.filter((movement) => !session.closedAt || new Date(movement.createdAt) <= new Date(session.closedAt));
    const isSaleReversal = (movement: ICashMovementEntry) => movement.type === 'saida' && movement.description.startsWith(SALE_REVERSAL_PREFIX);

    // specs/0276 REQ-2 — venda de delivery/retirada lançada nesta sessão mas acontecida fora do período dela
    // (pago sem nenhum caixa aberto, recuperado por `catchUpSalesWithoutSession`): conta aqui pelo lançamento.
    for (const movement of reconciled) {
      const method = movement.paymentMethod as PaymentMethod | undefined;
      if (movement.type !== 'entrada' || !movement.orderId || movement.paymentId || !method || !(method in salesByPaymentMethod)) continue;
      if (countedOrderIds.has(movement.orderId)) continue;
      if (reconciled.some((other) => other.orderId === movement.orderId && isSaleReversal(other))) continue;
      countedOrderIds.add(movement.orderId);
      salesByPaymentMethod[method] += movement.amount;
      totalSales += movement.amount;
      deliverySales += movement.amount;
    }

    const balanceByPaymentMethod: Record<PaymentMethod, number> = { ...salesByPaymentMethod };
    // specs/0226 T023 — pedido cancelado não é venda (fora dos totais acima), mas o saldo por forma de pagamento
    // acompanha o caixa: com o estorno pendente só existe a entrada nesta sessão; e o "Já devolvi" noutro dia lança
    // só a saída. Entrada e saída na mesma sessão se anulam.
    const cancelledIds = new Set(paidBeforeDeliveryOrders.filter((order) => order.status === 'cancelado').map((order) => order.id));
    for (const movement of reconciled) {
      const method = movement.paymentMethod as PaymentMethod | undefined;
      if (!movement.orderId || !method || !(method in balanceByPaymentMethod)) continue;
      const counterpart = reconciled.some(
        (other) => other.orderId === movement.orderId && (movement.type === 'entrada' ? isSaleReversal(other) : other.type === 'entrada'),
      );
      if (counterpart) continue;
      if (movement.type === 'entrada' && cancelledIds.has(movement.orderId)) balanceByPaymentMethod[method] += movement.amount;
      if (isSaleReversal(movement)) balanceByPaymentMethod[method] -= movement.amount;
    }
    for (const movement of reconciled) {
      if (movement.orderId) continue;
      // specs/0208-redesign-movimento-caixa (ajuste 08/11/2026, pedido explícito do usuário) —
      // lançamento manual agora pode informar a forma de pagamento (combobox no diálogo "Lançar
      // movimento"); sem ela, continua contando como dinheiro (comportamento de sempre).
      const method = (movement.paymentMethod as PaymentMethod | undefined) ?? 'cash';
      if (!(method in balanceByPaymentMethod)) continue;
      balanceByPaymentMethod[method] += movement.type === 'entrada' ? movement.amount : -movement.amount;
    }

    const calculatedBalance = await this.cashRegisterRepository.getCalculatedBalance(sessionId);
    // QA B08 — só o dinheiro é contado na gaveta. Fechamento antigo (sem `expectedCash`) mantém a conta de antes.
    const difference = session.closingBalance !== undefined
      ? Math.round((session.closingBalance - (session.expectedCash ?? calculatedBalance)) * 100) / 100
      : 0;

    // Pedido explícito do usuário (follow-up, achado real 06/11/2026) — venda automática lançada
    // num caixa já fechado (`addAutomaticEntry`, caso 2 do cabeçalho daquele método) fica de fora
    // da conferência acima (`calculatedBalance`/`difference`/`totalSales`/`tableSales`/
    // `deliverySales`/`balanceByPaymentMethod` continuam exatamente como estavam no momento do
    // fechamento, nunca mudam retroativamente) — mas nunca fica escondida: aparece aqui, separada,
    // pra quem olha o histórico ver claramente que entrou depois. Some sozinha dessa lista (e volta
    // a contar na conferência normal) se o caixa for reaberto — `reopen()` limpa `closedAt`, então
    // a comparação abaixo deixa de achar qualquer lançamento "tardio".
    const lateMovements = session.closedAt
      ? movements.filter((movement) => new Date(movement.createdAt) > new Date(session.closedAt!))
      : [];

    return { session, balanceByPaymentMethod, totalSales, calculatedBalance, difference, tableSales, deliverySales, lateMovements };
  }
}

/** specs/0379 T073 — entrada de mesa/balcão no caixa; a comanda do self-service diz o número dela. */
function tablePaymentDescription(input: AutomaticCashEntryInput, methodLabel: string): string {
  const partial = input.isPartialPayment ? ' - pagamento parcial' : '';
  if (input.comandaNumber !== undefined && input.comandaNumber !== null) {
    // T074 — com a mesa da comanda: "Comanda 1 (Mesa 5)"; sem mesa, só a comanda.
    const table = input.comandaTable?.trim();
    return `Comanda ${input.comandaNumber}${table ? ` (Mesa ${table})` : ''}${partial} - pedido #${input.orderNumber} (${methodLabel})`;
  }
  return `Mesa/balcão${partial} #${input.orderNumber} (${methodLabel})`;
}
