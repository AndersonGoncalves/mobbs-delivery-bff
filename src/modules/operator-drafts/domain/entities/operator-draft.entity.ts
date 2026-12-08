import { IOrderItem, PaymentMethod } from '../../../orders/domain/entities/order.entity';

/**
 * specs/0174-pdv-extensao-chrome-lateral — "dois rascunhos sincronizados entre a extensão e o PDV
 * web" (decisão confirmada do usuário, não dois carrinhos só locais). `delivery`/`pickup` mapeiam
 * 1:1 pro `OrderType` já existente em `orders/domain/entities/order.entity.ts`; `counter` (balcão)
 * também finaliza como `OrderType: 'table'` **sem** `tableId` (specs/0120 — balcão compartilha o
 * domínio de mesa, nunca um `OrderType` novo), reaproveitando o `Customer` avulso de balcão em vez
 * de inventar um atendimento anônimo paralelo.
 */
export type OperatorDraftModality = 'delivery' | 'pickup' | 'counter';

/** `'draft'`: editável livremente. `'finalizing'`: claim atômico em andamento (uma finalização já
 * está criando o pedido) — nenhuma segunda finalização pode progredir enquanto este status durar
 * (plan.md §6, "consistência da finalização concorrente"). `'finalized'`: só em rascunhos antigos
 * (antes de T032); hoje o espaço é liberado assim que o pedido é criado. */
export type OperatorDraftStatus = 'draft' | 'finalizing' | 'finalized';

export interface IOperatorDraftAdjustment {
  type: 'discount' | 'surcharge';
  mode: 'fixed' | 'percent';
  value: number;
  description?: string;
}

/** De onde partiu a última edição/finalização — só informativo (REQ-22: "rastreabilidade da
 * origem web/extensão"), nunca usado pra autorização. */
export type OperatorDraftOrigin = 'web' | 'extensao';

export interface IOperatorDraft {
  id: string;
  restaurantId: string;
  operatorId: string;
  slot: 1 | 2;
  /** Monotônico, incrementado a cada escrita aceita (`save`/`clear`/claim de finalize) — chave da
   * concorrência otimista (REQ-11/AC-8). */
  revision: number;
  modality: OperatorDraftModality;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryNeighborhood?: string;
  items: IOrderItem[];
  notes?: string;
  couponCode?: string;
  adjustment?: IOperatorDraftAdjustment;
  paymentMethod?: PaymentMethod;
  cashChangeFor?: number;
  status: OperatorDraftStatus;
  /** T032 — último pedido criado a partir deste espaço (sobrevive à liberação). */
  orderId?: string;
  /** T032 (REQ-23) — envio que criou `orderId`: repetir o MESMO envio devolve o mesmo pedido. */
  finalizedClientRequestId?: string;
  /** T033 — pedido e envio do claim em andamento (`status === 'finalizing'`): se o servidor cair no
   * meio, dizem se o pedido chegou a ser criado. */
  claimedOrderId?: string;
  claimedClientRequestId?: string;
  lastEditedFrom?: OperatorDraftOrigin;
  /** specs/0250 REQ-7/REQ-8 — encomenda levada a este espaço; gravado só pelo servidor (fora do
   * schema do `PUT`), a finalização marca a encomenda como convertida. Limpar o espaço apaga o
   * vínculo e a encomenda continua pendente (REQ-10). */
  encomendaId?: string;
  updatedAt: string;
}

/** Campos editáveis livremente via `PUT` — nunca inclui `id`/`restaurantId`/`operatorId`/`slot`/
 * `revision`/`status`/`orderId`/`finalizedClientRequestId` (controlados pelo servidor). */
export type OperatorDraftPatch = Pick<
  IOperatorDraft,
  | 'modality'
  | 'items'
> &
  Partial<
    Pick<
      IOperatorDraft,
      | 'customerId'
      | 'customerName'
      | 'customerPhone'
      | 'deliveryAddress'
      | 'deliveryNeighborhood'
      | 'notes'
      | 'couponCode'
      | 'adjustment'
      | 'paymentMethod'
      | 'cashChangeFor'
      | 'lastEditedFrom'
      | 'encomendaId'
    >
  >;

export function emptyDraftPatch(): OperatorDraftPatch {
  return { modality: 'delivery', items: [] };
}
