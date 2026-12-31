export type CashRegisterStatus = 'aberto' | 'fechado';

export type CashMovementType = 'entrada' | 'saida';

/**
 * docs/architecture/data-model.md §CashRegisterSession — um "turno" de caixa (specs/0014-financeiro
 * REQ-4/REQ-7/REQ-8). `closingBalance`, quando presente, é o valor **contado fisicamente** no
 * fechamento (REQ-7) — não o saldo calculado (esse é derivado sob demanda a partir de
 * `openingBalance` + `CashMovementEntry[]`, nunca persistido na sessão).
 */
export interface ICashRegisterSession {
  businessDate?: string;
  accountingEndAt?: string;
  id: string;
  restaurantId: string;
  openedAt: string;
  closedAt?: string;
  openingBalance: number;
  closingBalance?: number;
  /** QA B08 — dinheiro esperado na gaveta, congelado no fechamento (abertura + movimentos em
   * dinheiro). Ausente em fechamentos anteriores a esta regra, que mantêm a comparação com o saldo total. */
  expectedCash?: number;
  status: CashRegisterStatus;
  openedBy?: string;
  closedBy?: string;
  /** specs/0118-controle-caixa-automatico-redes-sociais REQ-3/REQ-5 — abertura disparada por
   * `CashRegisterService.ensureAutomaticSchedule` (sem operador), não por um `POST .../open`
   * manual. Ausente/`false` = abertura manual (comportamento de sempre). */
  openedAutomatically?: boolean;
  /** specs/0118-controle-caixa-automatico-redes-sociais REQ-4/REQ-5 — fechamento automático:
   * `closingBalance` é o saldo calculado (sem contagem física), não um valor contado pelo
   * operador — mostrado distinto no histórico (REQ-5). Ausente/`false` = fechamento manual. */
  closedAutomatically?: boolean;
  /** Ajuste explícito do usuário (02/11/2026) — só o dono pode reabrir um caixa já fechado
   * (`CashRegisterController.reopen`); registro de auditoria de quem/quando, igual
   * `openedBy`/`closedBy`. Volta a `status: 'aberto'`, sem `closedAt`/`closingBalance`/
   * `closedAutomatically` (a próxima conferência de fechamento define esses de novo). */
  reopenedBy?: string;
  reopenedAt?: string;
  /** specs/0342 REQ-2/REQ-3 — quem conferiu (ou corrigiu) o fundo de troco de um caixa aberto sozinho, e quando.
   * Ausente num caixa aberto automaticamente = a tela pede a confirmação. */
  openingConfirmedBy?: string;
  openingConfirmedAt?: string;
  /** specs/0380 REQ-8/REQ-9 — o fechamento automático foi adiado por mesa, balcão ou comanda aberta: quando (a primeira
   * vez nesta sessão) e o resumo ("2 mesas abertas"). A tela do Caixa mostra o aviso. */
  autoCloseBlockedAt?: string;
  autoCloseBlockedSummary?: string;
}

/**
 * docs/architecture/data-model.md §CashMovementEntry — REQ-5 (automático, só Pix, `orderId`
 * preenchido) e REQ-6 (manual, `orderId` ausente).
 */
export interface ICashMovementEntry {
  id: string;
  cashRegisterSessionId: string;
  type: CashMovementType;
  amount: number;
  description: string;
  orderId?: string;
  /** Forma do pagamento que gerou a entrada automática. Ausente no lançamento manual (conta como dinheiro). */
  paymentMethod?: string;
  /** Id do `tablePayment` quando a entrada veio de um pagamento de mesa/balcão. */
  paymentId?: string;
  /** specs/0387 REQ-1/REQ-3 — quem fez o movimento: id e nome no momento (o nome não muda se o usuário for renomeado
   * ou excluído). Sem pessoa por trás: só `operatorName: 'Automático'`. Movimento antigo (antes da 0387): ausentes. */
  operatorId?: string;
  operatorName?: string;
  createdAt: string;
}
