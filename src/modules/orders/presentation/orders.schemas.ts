import { z } from 'zod';

import { IOrderItemSelection } from '../domain/entities/order.entity';
import { RAPPI_REJECT_TYPE_KEYS } from '../../rappi-integration/domain/rappi-status-mapping';

/**
 * Bug real reportado rodando o app de verdade contra o BFF: `.optional()` sozinho só aceita a
 * chave *ausente* do JSON — um cliente que serializa `"campo": null` explicitamente pra "sem
 * valor" (em vez de omitir a chave) derrubava a validação com "expected string, received null".
 * `.nullable()` + `.transform()` aceita os dois formatos (ausente ou `null`) e normaliza pra
 * `undefined`, mantendo o tipo inferido (`string | undefined`) igual ao que o resto do código já
 * espera — sem precisar mudar nenhuma assinatura de função que já consome esses campos.
 */
const optionalString = (schema: z.ZodString) =>
  schema
    .optional()
    .nullable()
    .transform((value) => value ?? undefined);

// specs/0005-checkout — árvore recursiva (produto composto, mesmo motivo de
// `nestedAdditionalGroups` em catalog/presentation) precisa de `z.lazy()`.
// specs/0155-app-totem-autoatendimento — exportado pra `totem.schemas.ts` reaproveitar a mesma
// validação de item/seleção (nunca redefinir o formato em paralelo).
export const orderItemSelectionSchema: z.ZodType<IOrderItemSelection> = z.lazy(() =>
  z.object({
    groupName: z.string().min(1),
    optionName: z.string().min(1),
    priceDelta: z.number(),
    nestedSelections: z.array(orderItemSelectionSchema).default([]),
  }),
);

export const orderItemSchema = z.object({
  id: z.string().min(1),
  productId: z.string().min(1),
  productName: z.string().min(1),
  // specs/0379 REQ-11 — decimal (até 3 casas) só passa aqui; "inteiro para item por unidade, 0,001 a 50 kg para
  // item por peso" depende do produto e é conferido no domínio (`assertOrderItemQuantities`).
  quantity: z
    .number()
    .positive()
    .refine((value) => Math.abs(Math.round(value * 1000) - value * 1000) < 1e-6, 'Quantidade com no máximo 3 casas decimais'),
  unitPrice: z.number().nonnegative(),
  selections: z.array(orderItemSelectionSchema).default([]),
  notes: optionalString(z.string()),
  // specs/0379 D3/D8 — só aproveitados em item de produto vendido por peso (ignorados nos demais). `soldByWeight`/
  // `unit` só servem para o rascunho do PDV lembrar como mostrar a linha: na finalização o BFF recalcula tudo pelo
  // produto (`applyOrderItemWeight`), nunca confia neles.
  weighedKg: z.number().positive().max(50).optional(),
  weightSource: z.enum(['scale', 'manual', 'label']).optional(),
  soldByWeight: z.boolean().optional(),
  unit: z.enum(['UN', 'KG', 'L', 'CX', 'PC', 'M']).optional(),
});

/**
 * REQ-6/REQ-7: endereço só é exigido quando `orderType == 'delivery'`; operadora do cartão só
 * quando `paymentMethod` é `creditCard`/`debitCard` — validado no BFF via `.superRefine`, não só
 * no formulário do app (mesma regra de "nunca confiar só no client" já aplicada em
 * `restaurants.schemas.ts`, `businessHourSchema`).
 */
export const createOrderSchema = z
  .object({
    restaurantId: z.string().min(1),
    idempotencyKey: z.string().min(1).max(128).optional(),
    items: z.array(orderItemSchema).min(1),
    orderType: z.enum(['delivery', 'pickup']),
    deliveryAddress: optionalString(z.string().min(1)),
    // Bairro do endereço escolhido: no modo de taxa por bairro, é a chave da zona que define a taxa cobrada.
    deliveryNeighborhood: optionalString(z.string().min(1)),
    // specs/0249 S46 — cidade do endereço; com taxa fixa, o pedido só é aceito nas cidades atendidas.
    deliveryCity: optionalString(z.string().min(1).max(80)),
    notes: optionalString(z.string()),
    paymentMethod: z.enum(['creditCard', 'creditCardOnline', 'debitCard', 'pix', 'cash']),
    cardBrand: optionalString(z.string().min(1)),
    // specs/0080-troco-pagamento-dinheiro-checkout REQ-2 — opcional mesmo em dinheiro ("se não
    // precisar, deixe em branco"); sem validação de negócio (fora de escopo — é só informativo
    // pro entregador separar o troco, mesmo espírito de `cardBrand`).
    cashChangeFor: z.coerce.number().positive().optional(),
    // specs/0022-cupons-desconto REQ-2 — opcional; o app só manda quando o cliente digitou e
    // "aplicou" um código no checkout. Revalidado sempre no controller (nunca confia no desconto
    // calculado pelo app) — este schema só garante o formato, não a validade do cupom em si.
    couponCode: optionalString(z.string().min(1)),
    // specs/0131-cashback-app REQ-4/REQ-5 — quanto do saldo de cashback o cliente quer usar neste
    // pedido (app manda o próprio saldo lido, pra "usar tudo"). Nunca confia nesse valor: o
    // controller sempre revalida contra o saldo real e o total do pedido (REQ-7).
    cashbackAmount: z.coerce.number().positive().optional(),
    // specs/0360 REQ-11 — início da janela escolhida (ISO). Conferido contra os horários oferecidos no controller.
    scheduledFor: optionalString(z.string().datetime({ offset: true })),
  })
  .superRefine((data, ctx) => {
    if (data.orderType === 'delivery' && !data.deliveryAddress) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deliveryAddress'],
        message: 'Endereço de entrega é obrigatório para pedidos de Delivery',
      });
    }
  });

export type CreateOrderPayload = z.infer<typeof createOrderSchema>;

const orderStatusEnum = z.enum(['aguardandoConfirmacao', 'confirmado', 'emPreparo', 'saiuParaEntrega', 'entregue', 'cancelado']);

/** specs/0008-acompanhamento-vendas REQ-2/REQ-5 — status de destino; a transição em si é validada pelo controller. */
export const updateOrderStatusSchema = z.object({
  status: orderStatusEnum,
});

/**
 * specs/0125 — null remove a atribuição; um id será validado contra o restaurante no controller.
 * specs/0137-papeis-garcom-motoboy REQ-6 — `motoboyId` passou a ser o id de um `RestaurantOperator`
 * com papel `motoboy` (não mais de um `Motoboy` cadastral); nome do campo mantido igual, só a
 * entidade validada contra mudou (web não precisou ser alterada nesse ponto).
 */
export const assignOrderMotoboySchema = z.object({
  motoboyId: z.string().min(1).nullable(),
});

/** REQ-3 — motivo é obrigatório pro cancelamento pela retaguarda (diferente do cancelamento do cliente, specs/0006). */
export const cancelOrderWithReasonSchema = z.object({
  reason: z.string().min(1, 'Motivo do cancelamento é obrigatório'),
  // specs/0090 T017 — pedido do iFood: código do motivo escolhido na lista do próprio iFood
  // (`GET .../ifood-cancellation-reasons`). Sem ele o cancelamento fica só local.
  ifoodCancellationCode: z.string().min(1).optional(),
  // specs/0308-integracao-rappi REQ-7 — motivo da Rappi, obrigatório para recusar um pedido Rappi
  // ainda não aceito (`cancel_type` da API).
  rappiCancelType: z.enum(RAPPI_REJECT_TYPE_KEYS).optional(),
});

/**
 * specs/0140-confirmacao-automatica-pix REQ-1b — contrato mínimo, gateway-agnóstico: identificador
 * do pedido + status do pagamento. `status` é uma string livre (não um enum fechado) de propósito
 * — cada provedor tem seu próprio vocabulário de status; o controller só reage a `'aprovado'`,
 * qualquer outro valor é um no-op (204). Validar o vocabulário específico de um provedor é escopo
 * da spec de gateway que for integrá-lo (`specs/0101`/`specs/0170`), não desta.
 */
export const pixConfirmedWebhookSchema = z.object({
  orderId: z.string().min(1),
  status: z.string().min(1),
});

const isoDateString = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Data inválida');

/** REQ-4 — período do painel de vendas, vindo de query params (`GET /restaurants/me/sales-summary?from=...&to=...`). */
export const salesSummaryQuerySchema = z.object({
  from: isoDateString,
  to: isoDateString,
});

/** specs/0235 REQ-3 — aceitar a negociação de cancelamento do iFood (motivo só quando o iFood mandou lista). */
export const acceptIFoodDisputeSchema = z.object({
  reason: z.string().trim().min(1).optional(),
});

/** specs/0235 REQ-3 — recusar a negociação de cancelamento do iFood (motivo obrigatório). */
export const rejectIFoodDisputeSchema = z.object({
  reason: z.string().trim().min(1, 'Motivo da recusa é obrigatório'),
});
