import { z } from 'zod';

export interface TableSelectionInput {
  groupName: string;
  optionName: string;
  nestedSelections?: TableSelectionInput[];
}

export const saveTableSchema = z.object({
  name: z.string().trim().min(1, 'Nome da mesa é obrigatório'),
  capacity: z.number().int().positive().optional(),
});

export const createTableRangeSchema = z
  .object({ from: z.number().int().positive(), to: z.number().int().positive() })
  .refine(({ from, to }) => to >= from && to - from < 100, 'Faixa inválida (máximo de 100 mesas)');

export const tablePositionSchema = z.object({
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  width: z.number().min(80),
  height: z.number().min(60),
});

export const updateTablePositionSchema = z.object({ position: tablePositionSchema });

export const saveTableWaiterSchema = z.object({ name: z.string().trim().min(1, 'Nome do garçom é obrigatório') });

const tableMapDecorationSchema = z.object({
  id: z.string().min(1).optional(),
  label: z.string().trim().min(1),
  type: z.enum(['wall', 'bar', 'kitchen', 'entrance', 'counter', 'other']),
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  width: z.number().min(24),
  height: z.number().min(24),
});

const dayOfWeekSchema = z.enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);

export const saveTableMapLayoutSchema = z.object({
  decorations: z.array(tableMapDecorationSchema).max(100),
  spendingLimit: z.number().positive().nullable().optional(),
  counterPositions: z.record(z.string().min(1), z.object({ x: z.number().nonnegative(), y: z.number().nonnegative() })).optional(),
  liveMusicDays: z.array(dayOfWeekSchema).optional(),
});

const tableSelectionSchema: z.ZodType<TableSelectionInput> = z.lazy(() =>
  z.object({
    groupName: z.string().min(1),
    optionName: z.string().min(1),
    nestedSelections: z.array(tableSelectionSchema).optional(),
  }),
);

export const openTableOrderSchema = z.object({
  tableId: z.string().min(1).nullable().optional(),
  waiterId: z.string().min(1).nullable().optional(),
  // specs/0199-painel-pedidos-por-periodo AC-4 — distingue mesa aberta pelo app
  // mobbs-delivery-comanda (tablet) da aberta pela retaguarda web, mesmo padrão de `origin` já
  // usado em operator-drafts (specs/0174).
  origin: z.enum(['web', 'comanda']).optional(),
});

// specs/0249 S29 — garçom (RestaurantOperator com papel `garcom`) de um pedido de mesa, inclusive já fechado.
// specs/0379 REQ-38 — garçom da mesa para as comandas dela.
export const setComandasWaiterSchema = z.object({
  orderIds: z.array(z.string().min(1)).min(1).max(100),
  waiterId: z.string().min(1),
});

export const setTableOrderWaiterSchema = z.object({
  waiterId: z.string().trim().min(1, 'Escolha o garçom'),
});

// Achado crítico da auditoria pré-produção (31/10/2026) — "sem idempotência real — nem no app,
// nem no servidor": operationId era opcional e o controller gerava uma chave ALEATÓRIA quando
// ausente (`table-service.controller.ts`), o que anula a própria deduplicação — um retry que
// não manda a MESMA chave nunca é reconhecido como repetição. Agora obrigatória nos dois
// schemas; o app (mobbs-delivery-comanda) já gera e reaproveita a sua.
// specs/0214-estorno-sobrepagamento-mesa REQ-1/REQ-2 — `confirmed` opcional: ausente/`false`,
// uma redução que deixaria o pedido sobre-pago responde 409 sem aplicar; `true` aplica mesmo
// assim e lança o estorno do excedente.
export const updateTableOrderItemQuantitySchema = z.object({
  quantity: z.number().int().min(0).max(99),
  operationId: z.string().min(1),
  confirmed: z.boolean().optional(),
});
export const transferTableOrderSchema = z.object({ tableId: z.string().min(1) });

export const addTableOrderItemSchema = z.object({
  productId: z.string().min(1),
  // specs/0379 REQ-21 — até 3 casas decimais passa aqui; "inteiro de 1 a 99 para item por unidade, 0,001 a 50 kg para
  // produto por peso" depende do produto e é conferido no domínio (`assertOrderItemQuantities` em `addItem`).
  quantity: z
    .number()
    .positive()
    .max(99)
    .refine((value) => Math.abs(Math.round(value * 1000) - value * 1000) < 1e-6, 'Quantidade com no máximo 3 casas decimais'),
  weighedKg: z.number().positive().max(50).optional(),
  weightSource: z.enum(['scale', 'manual', 'label']).optional(),
  selections: z.array(tableSelectionSchema).default([]),
  notes: z.string().max(500).optional(),
  operationId: z.string().min(1),
});

export const tableOrderAdjustmentsSchema = z.object({
  serviceChargePercent: z.number().min(0).max(100).optional(),
  coverCharge: z.number().nonnegative().optional(),
  adjustment: z.object({
    type: z.enum(['discount', 'surcharge']),
    mode: z.enum(['fixed', 'percent']),
    value: z.number().nonnegative(),
    description: z.string().trim().max(200).optional(),
  }).nullable().optional(),
  peopleCount: z.number().int().positive().nullable().optional(),
  // specs/0214-estorno-sobrepagamento-mesa REQ-1/REQ-2 — mesmo raciocínio de `confirmed` em
  // `updateTableOrderItemQuantitySchema`.
  confirmed: z.boolean().optional(),
});

// specs/0214-estorno-sobrepagamento-mesa REQ-6/REQ-7 — motivo obrigatório (mesmo padrão de
// `cancelOrderWithReasonSchema`, `orders.schemas.ts`; cópia local pra não criar import entre
// módulos de presentation).
// specs/0393 REQ-2 — sem itens e sem pagamento o motivo é opcional; o serviço exige quando há algo lançado.
export const cancelTableOrderSchema = z.object({
  reason: z.string().trim().optional(),
});

const tablePaymentSchema = z.object({
  method: z.enum(['creditCard', 'debitCard', 'pix', 'cash']),
  amount: z.number().positive(),
});

export const addTablePaymentSchema = tablePaymentSchema;
// Achado crítico da auditoria pré-produção (31/10/2026) — "fechar comanda ... vale desenhar a
// idempotência certa desde o início, não repetir o mesmo problema do lançamento de item":
// `clientRequestId` obrigatório, mesmo padrão de `operationId` em `addTableOrderItemSchema`/
// `updateTableOrderItemQuantitySchema` — o app (mobbs-delivery-comanda) gera uma vez por
// tentativa de fechar e reenvia a MESMA em qualquer retry.
export const closeTableOrderSchema = z.object({
  payments: z.array(tablePaymentSchema).default([]),
  clientRequestId: z.string().min(1),
});
const tableHistoryDateSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Data inválida');
// specs/0252 REQ-13 — `status=cancelado` lista os atendimentos cancelados; sem ele, os fechados (como antes).
export const tableOrderHistoryQuerySchema = z.object({ from: tableHistoryDateSchema, to: tableHistoryDateSchema, status: z.enum(['entregue', 'cancelado']).optional() })
  .refine(({ from, to }) => new Date(from).getTime() < new Date(to).getTime(), 'Período inválido');
export const tableOrderIdSchema = z.object({ orderId: z.string().min(1) });

// specs/0379 REQ-20/REQ-28 — "lançar na comanda N": número do cartão (a faixa vem das configurações do restaurante).
export const comandaNumberSchema = z.object({ number: z.coerce.number().int().positive().max(99999) });
export const openComandaSchema = z.object({ origin: z.enum(['web', 'comanda']).optional() });
// specs/0379 REQ-30 — mesa onde o cliente da comanda sentou; vazio/null apaga.
export const setComandaTableSchema = z.object({ table: z.string().trim().max(40).nullable() });
