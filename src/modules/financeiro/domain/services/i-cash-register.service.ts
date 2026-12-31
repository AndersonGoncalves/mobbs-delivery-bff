import type { CashRegisterCloseBlockersResponse } from '../cash-register-close-blockers';
import { ICashMovementEntry, ICashRegisterSession } from '../entities/cash-register.entity';
import type { CashMovementOperator } from '../repositories/cash-register.repository.interface';

/**
 * specs/0014-financeiro REQ-5 — entrada usada pelo módulo `orders` ao marcar um pedido como
 * entregue/retirado. Deliberadamente **não** importa `IOrder` (`modules/orders/domain/entities`)
 * pra não criar uma dependência circular entre os dois módulos (orders -> este serviço,
 * financeiro -> nada de orders) — mesmo raciocínio de inversão de dependência já aplicado entre
 * módulos Flutter (`.claude/skills/add-module`), adaptado pro BFF: o módulo provedor do serviço
 * (financeiro) expõe a interface (mesmo padrão de `IWhatsAppNotificationService`, definida em
 * `notifications` e consumida por `orders`), mas com um DTO próprio em vez do tipo de domínio do
 * chamador.
 */
export interface AutomaticCashEntryInput {
  restaurantId: string;
  orderId: string;
  orderNumber: number;
  amount: number;
  /**
   * Comparado com `'pix'` dentro da implementação — recebido como `string` (não o enum
   * `PaymentMethod` de `orders/domain/entities`) justamente pra não importar esse módulo aqui.
   */
  paymentMethod: string;
  /** Id do pagamento de mesa/balcão. Sem ele, a venda (delivery/retirada) é uma entrada por pedido. */
  paymentId?: string;
  /** Pedido explícito do usuário (11/11/2026) — `true` só quando o pagamento vem de "Registrar
   * parcial" (`TableOrderService.addPartialPayment`, mesa/balcão ainda aberta); os pagamentos do
   * fechamento de conta (`closeOrder`, mesmo com mais de uma forma de pagamento dividida) nunca
   * marcam isso, mesmo sendo também `paymentId`-based — a descrição do movimento só destaca
   * "pagamento parcial" pro primeiro caso. */
  isPartialPayment?: boolean;
  /** specs/0379 T073 — comanda do self-service ("paga na saída com comanda"): a descrição do movimento diz
   * "Comanda N - pedido #X" em vez de "Mesa/balcão #X". Lojas sem comanda nunca mandam isso. */
  comandaNumber?: number;
  /** specs/0379 T074 — mesa onde o cliente da comanda sentou (opcional): "Comanda N (Mesa M) - pedido #X". */
  comandaTable?: string;
  /** specs/0276 REQ-3 — `Order.source` (só pra descrição): cartão online de plataforma vira
   * "99Food (online)"/"iFood (online)"/"Keeta (online)" em vez de "Cartão (online)". */
  source?: string;
  /** specs/0387 REQ-2/REQ-3 — quem fez a ação que lançou no caixa; ausente = "Automático" (banco, marketplace). */
  operator?: CashMovementOperator;
}

/**
 * specs/0118-controle-caixa-automatico-redes-sociais — resultado de `getBalanceByPaymentMethod`/
 * `getClosingSummary`: chaves são os valores de `PaymentMethod` (`modules/orders/domain/entities`),
 * mas como `string` por propósito — mesmo raciocínio de `AutomaticCashEntryInput.paymentMethod`
 * acima, evita importar o tipo de `orders` neste arquivo de domínio.
 */
export type CashBalanceByPaymentMethod = Record<string, number>;

/** REQ-9/REQ-10 — resumo de uma sessão (aberta = "saldo atual", fechada = um item do histórico). */
export interface CashClosingSummary {
  session: ICashRegisterSession;
  balanceByPaymentMethod: CashBalanceByPaymentMethod;
  /** Soma de `Order.total` (status `entregue`) no período da sessão, sem os ajustes manuais que
   * `balanceByPaymentMethod.cash` inclui. */
  totalSales: number;
  /** `openingBalance` + entradas − saídas, sempre recalculado (nunca persistido). */
  calculatedBalance: number;
  /** Sessão aberta: sempre `0` (ainda não fechou). Sessão fechada: `closingBalance` − `session.expectedCash`
   * (ou − `calculatedBalance`, em fechamento anterior ao QA B08). */
  difference: number;
  /** (achado real, pedido explícito do usuário) — mesmo recorte de `tableSales`/`deliverySales`
   * já usado em "Movimento do dia", agora também no histórico de fechamentos. */
  tableSales: number;
  deliverySales: number;
  /** Pedido explícito do usuário (follow-up, achado real 06/11/2026) — vendas automáticas
   * lançadas DEPOIS do fechamento desta sessão (`addAutomaticEntry`, quando não existe nenhuma
   * sessão aberta mas a de hoje já existe fechada). Ficam de fora de todos os campos acima
   * (conferência já feita nunca muda retroativamente), mas aparecem aqui pra nunca ficar
   * escondidas. Sessão ainda aberta: sempre `[]` (nada pode ser "tardio" antes do fechamento). */
  lateMovements: ICashMovementEntry[];
}

/**
 * Em modo automático, verifica a abertura pelo horário do restaurante antes do lançamento
 * (`ensureAutomaticSchedule`). Em qualquer modo, uma venda nunca fica sem caixa pra entrar —
 * se não existe nenhuma sessão aberta, `addAutomaticEntry` abre uma (primeira venda do dia) ou
 * lança na de hoje já fechada, marcado como tardio (`CashClosingSummary.lateMovements`) — ver
 * cabeçalho completo do método.
 *
 * `syncOpenSession` recria as entradas que faltam na sessão aberta (pagamentos recebidos antes
 * desta regra, ou com a sessão já aberta).
 *
 * specs/0118-controle-caixa-automatico-redes-sociais — `ensureAutomaticSchedule`/
 * `getBalanceByPaymentMethod`/`getClosingSummary` adicionados pra REQ-3/REQ-4/REQ-9/REQ-10/REQ-11.
 */
export interface ICashRegisterService {
  addAutomaticEntry(input: AutomaticCashEntryInput): Promise<void>;

  /**
   * specs/0213-caixa-pix-na-confirmacao REQ-3/REQ-4 — estorno (saída) do lançamento automático
   * de um pedido Pix cancelado depois de já ter passado por `'confirmado'` (onde
   * `addAutomaticEntry` acima já lançou a entrada). Mesmo input, dedup própria (nunca estornar o
   * mesmo `orderId` duas vezes).
   */
  addAutomaticReversalEntry(input: AutomaticCashEntryInput): Promise<void>;

  /**
   * specs/0214-estorno-sobrepagamento-mesa REQ-2/REQ-8 — troco/estorno parcial de uma comanda de
   * mesa/balcão (edição que deixou saldo sobre-pago, ou cancelamento com pagamento já recebido).
   * DIFERENTE de `addAutomaticReversalEntry` acima: SEM dedup própria — pode acontecer mais de
   * uma vez no mesmo pedido (cada evento é novo).
   */
  addPartialRefundEntry(input: AutomaticCashEntryInput): Promise<void>;

  /** Garante um movimento para cada pagamento já recebido na sessão aberta. */
  syncOpenSession(restaurantId: string, sessionId?: string): Promise<void>;

  /**
   * 0176: abertura lazy por data civil, seguindo businessHours. Nunca fecha automaticamente
   * nem reabre uma data já fechada (fechamento automático é outro mecanismo, independente,
   * ver `closeDueAutomaticSessions` abaixo — specs/0216). Caixas de datas anteriores permanecem
   * pendentes.
   */
  ensureAutomaticSchedule(restaurantId: string, now?: Date): Promise<void>;

  /** specs/0216-fechamento-automatico-caixa REQ-3 — fecha, pra todo restaurante com
   * `cashRegisterAutoCloseMode: 'automatic'`, a sessão aberta cujo horário configurado
   * (`cashRegisterAutoCloseTime`) já passou. Chamada por um worker periódico, nunca por uma rota
   * HTTP (diferente de `ensureAutomaticSchedule`, que é reativa). */
  closeDueAutomaticSessions(now?: Date): Promise<void>;
  /** specs/0380 REQ-3 — mesas, balcão e comandas abertos (qualquer data) e se a trava da loja está ligada. */
  getCloseBlockers(restaurantId: string): Promise<CashRegisterCloseBlockersResponse>;

  /** REQ-9 — saldo da sessão (aberta ou fechada) separado por forma de pagamento. */
  getBalanceByPaymentMethod(sessionId: string): Promise<CashBalanceByPaymentMethod>;

  /** REQ-9/REQ-10 — mesmo cálculo de `getBalanceByPaymentMethod`, com o resto do resumo usado
   * tanto pelo "saldo atual" (sessão aberta) quanto pelo histórico de fechamentos. */
  getClosingSummary(sessionId: string): Promise<CashClosingSummary>;
}
