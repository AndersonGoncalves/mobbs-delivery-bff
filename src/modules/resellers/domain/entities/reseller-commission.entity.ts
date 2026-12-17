/** specs/0205-comissao-revendedor — tipo da `SubscriptionObligation` (`modules/platform-billing`)
 * que gerou a comissão; carregado aqui só pra exibição, nunca recalculado a partir dele. */
export type ResellerCommissionObligationKind = 'monthly' | 'monthly-prorated' | 'annual-initial' | 'annual-renewal';

export type ResellerCommissionStatus = 'pendente' | 'pago' | 'cancelada';

/** specs/0309 REQ-23 — regra que gerou a comissão: venda (contrato de parceria) ou suporte (aditivo). */
export type ResellerCommissionRule = 'venda_mensal' | 'venda_anual' | 'suporte_mensal' | 'suporte_anual';

/** specs/0309 — `rateBps` exibido para comissões de venda (o cálculo do anual continua `/3`). */
export const SALE_MONTHLY_RATE_BPS = 10000;
export const SALE_ANNUAL_RATE_BPS = 3333;

/** Comissões gravadas antes da 0309 não têm `rule`/`rateBps`/`baseCents` — derivados do `kind`. */
export function legacyRuleFromKind(kind: ResellerCommissionObligationKind): { rule: ResellerCommissionRule; rateBps: number } {
  return kind === 'annual-initial' || kind === 'annual-renewal'
    ? { rule: 'venda_anual', rateBps: SALE_ANNUAL_RATE_BPS }
    : { rule: 'venda_mensal', rateBps: SALE_MONTHLY_RATE_BPS };
}

/**
 * Uma comissão gerada quando uma `SubscriptionObligation` de um cliente efetivado
 * (`IResellerClient`) é paga — nunca mais de uma por obligation (índice único em
 * `subscriptionObligationId`, plan.md). `commissionCents` já é o valor devido ao revendedor
 * (100% da obligation se mensal/mensal-proporcional, 1/3 se anual — regra fixa, calculada uma
 * única vez na criação, nunca recalculada depois).
 */
export interface IResellerCommission {
  id: string;
  resellerId: string;
  restaurantId: string;
  subscriptionObligationId: string;
  obligationKind: ResellerCommissionObligationKind;
  obligationAmountCents: number;
  commissionCents: number;
  status: ResellerCommissionStatus;
  createdAt: Date;
  /** Pago manualmente (Pix por fora) pelo administrador — REQ-11. */
  paidAt?: Date;
  /** Cancelada por estorno da obligation de origem, enquanto ainda `pendente` — REQ-8. */
  cancelledAt?: Date;
  /** REQ-9 — a obligation foi estornada DEPOIS de a comissão já estar `pago`; nunca reverte o
   * pagamento, só registra a data pra auditoria/visibilidade do administrador. */
  obligationRefundedAt?: Date;
  /** specs/0309 REQ-23 — regra aplicada, percentual (pontos-base) e base de cálculo (valor pago considerado). */
  rule: ResellerCommissionRule;
  rateBps: number;
  baseCents: number;
  /** specs/0309 — vínculo de suporte que justificou a regra `suporte_*`. */
  supportAgreementId?: string;
  /** Competência `YYYY-MM` da obligation (extrato/filtro), quando houver. */
  referenceMonth?: string;
  /** specs/0309 REQ-15(b) — último recálculo por estorno parcial. */
  recalculatedAt?: Date;
  /** specs/0309 REQ-16 — voltou de `cancelada` para `pendente` ("Cobrar de novo"). */
  reactivatedAt?: Date;
}
