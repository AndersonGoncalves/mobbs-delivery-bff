import { CashMovementType, ICashMovementEntry, ICashRegisterSession } from '../entities/cash-register.entity';

/** specs/0387 REQ-1 — usuário do movimento: `id` do operador e o nome (ou e-mail) no momento. */
export interface CashMovementOperator {
  id?: string;
  name: string;
}

/** specs/0387 REQ-3 — movimento sem pessoa por trás (banco, marketplace, abertura/fechamento automático). */
export const AUTOMATIC_CASH_OPERATOR_NAME = 'Automático';

export interface NewCashMovementInput {
  type: CashMovementType;
  amount: number;
  description: string;
  /** Preenchido no lançamento automático de uma venda, nunca no manual. */
  orderId?: string;
  paymentMethod?: string;
  paymentId?: string;
  /** specs/0387 REQ-1 — quem fez o movimento; ausente = "Automático" (ver `CashMovementOperator`). */
  operator?: CashMovementOperator;
  /** QA B17 (04/12/2026) — só a reconstrução (`syncOpenSession`): o horário em que a venda aconteceu, não o de agora. */
  createdAt?: Date;
}

export interface CloseCashRegisterResult {
  session: ICashRegisterSession;
  /** `openingBalance` + entradas − saídas, calculado sob demanda (nunca persistido). */
  calculatedBalance: number;
  /** QA B08 — dinheiro esperado na gaveta (abertura + movimentos em dinheiro), sem Pix/cartões. */
  expectedCash: number;
  /** REQ-7 — `countedValue` (contado fisicamente) − `expectedCash`. */
  difference: number;
  tableSales?: number;
  deliverySales?: number;
}

export interface ICashRegisterRepository {
  /** A sessão aberta agora, de qualquer `businessDate` (a invariante "nunca mais de uma aberta
   * ao mesmo tempo" garante no máximo 1 resultado — equivalente a `findPendingSessions()[0]`). */
  findOpenSessionByRestaurant(restaurantId: string): Promise<ICashRegisterSession | null>;
  findSessionByDate(restaurantId: string, date: string): Promise<ICashRegisterSession | null>;
  findPendingSessions(restaurantId: string): Promise<ICashRegisterSession[]>;
  /** specs/0219-multiplas-sessoes-caixa-por-dia — sessões FECHADAS de um `businessDate` (mais
   * antiga primeiro); com múltiplas sessões por dia, pode ter mais de um resultado. Usado pelo
   * seletor "Caixa para conferência" (web) e pelo fallback de lançamento tardio (o último item é
   * a sessão fechada mais recente do dia). */
  findClosedSessionsForDate(restaurantId: string, date: string): Promise<ICashRegisterSession[]>;
  findById(id: string): Promise<ICashRegisterSession | null>;
  /** specs/0118-controle-caixa-automatico-redes-sociais REQ-3 — `openedAutomatically` default
   * `false`/ausente (abertura manual, comportamento de sempre); `true` quando chamado por
   * `CashRegisterService.ensureAutomaticSchedule`. */
  open(restaurantId: string, openingBalance: number, openedBy?: string, openedAutomatically?: boolean, now?: Date): Promise<ICashRegisterSession>;
  addMovement(sessionId: string, input: NewCashMovementInput): Promise<ICashMovementEntry>;
  listMovements(sessionId: string): Promise<ICashMovementEntry[]>;
  /** specs/0226 T023 — movimentos automáticos de um pedido, em qualquer sessão. */
  listMovementsByOrder(orderId: string): Promise<ICashMovementEntry[]>;
  /** REQ-7 — calcula o saldo (abertura + entradas − saídas) sem persistir nada. */
  getCalculatedBalance(sessionId: string): Promise<number>;
  /** QA B08 — só a parte em dinheiro do saldo; movimento sem forma de pagamento conta como dinheiro. */
  getExpectedCash(sessionId: string): Promise<number>;
  /** Fechamento sempre manual; campo legado permanece somente por compatibilidade histórica. */
  close(sessionId: string, countedValue: number, closedBy?: string, closedAutomatically?: boolean): Promise<CloseCashRegisterResult>;
  /** Ajuste explícito do usuário (02/11/2026) — reabre um caixa `fechado` (volta a `aberto`, sem
   * `closedAt`/`closingBalance`/`closedAutomatically`); só chamado depois de `requireOwnerRole()`
   * no controller. Lança se a sessão não estiver `fechado` (corrida com outro fechamento/reabertura
   * concorrente). */
  reopen(sessionId: string, reopenedBy?: string, now?: Date): Promise<ICashRegisterSession>;
  /** specs/0342 REQ-3 — grava o fundo de troco conferido de um caixa aberto (ConflictError se já fechado). */
  /** specs/0380 REQ-9 — marca o fechamento automático adiado, só na primeira vez por sessão (`true` = marcou agora). */
  markAutoCloseBlocked(sessionId: string, summary: string, now?: Date): Promise<boolean>;
  confirmOpeningBalance(sessionId: string, openingBalance: number, confirmedBy?: string, now?: Date): Promise<ICashRegisterSession>;
  /** Pedido explícito do usuário (18/11/2026) — tela de suporte da plataforma: acha o caixa
   * fechado mais recente do restaurante pra reabrir sem o admin precisar saber o `sessionId`
   * (mesmo raciocínio de `findPendingSessions`, mas `status: 'fechado'`, mais recente primeiro). */
  findLatestClosedSession(restaurantId: string): Promise<ICashRegisterSession | null>;
  /** specs/0118-controle-caixa-automatico-redes-sociais REQ-10 — fechamentos (`status: 'fechado'`)
   * cujo `closedAt` cai dentro de `[from, to]`, mais antigo primeiro. */
  findClosedSessionsBetween(restaurantId: string, from: Date, to: Date): Promise<ICashRegisterSession[]>;
  /** (ajuste, pedido explícito do usuário) — era só manuais (sem `orderId`); "Entradas e saídas"
   * do Histórico escondia as vendas automáticas (mesa/balcão, delivery) do período, mostrando só
   * sangria/suprimento. Agora todo `CashMovementEntry` de qualquer sessão deste restaurante, com
   * `createdAt` em `[from, to]` — manual ou automático. */
  findMovementsByRestaurantBetween(restaurantId: string, from: Date, to: Date): Promise<ICashMovementEntry[]>;
}
