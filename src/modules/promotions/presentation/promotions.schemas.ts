import { z } from 'zod';

const isoDateString = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Data inválida');

// specs/0249 S22 — agendamento opcional: dias da semana (mesmos nomes de `Product.activeDays`) e
// UMA faixa de horário `HH:MM` (00:00–23:59).
const dayOfWeekSchema = z.enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido (use HH:MM)');

/** REQ-1/REQ-7 — mesmo formato pra criar (`POST`) e editar (`PUT`). */
export const savePromotionSchema = z
  .object({
    name: z.string().min(1, 'Nome é obrigatório'),
    discountPercentage: z.number().positive('Percentual de desconto deve ser maior que zero').max(100, 'Percentual de desconto não pode ser maior que 100%'),
    productIds: z.array(z.string().min(1)).min(1, 'Selecione ao menos um produto'),
    isActive: z.boolean().optional().default(true),
    startDate: isoDateString,
    // specs/0084 — vazio/ausente = sem data de fim determinada (promoção "aberta").
    endDate: isoDateString.optional(),
    activeDays: z
      .array(dayOfWeekSchema)
      .refine((days) => new Set(days).size === days.length, 'Dia da semana repetido')
      .optional(),
    scheduleStartTime: timeOfDaySchema.optional(),
    scheduleEndTime: timeOfDaySchema.optional(),
  })
  .superRefine((data, ctx) => {
    // specs/0249 S22 — a faixa precisa dos dois horários, e início ≠ fim (fim < início = passa da meia-noite).
    if (Boolean(data.scheduleStartTime) !== Boolean(data.scheduleEndTime)) {
      const path = data.scheduleStartTime ? 'scheduleEndTime' : 'scheduleStartTime';
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message: 'Informe o horário de início e o de fim' });
    } else if (data.scheduleStartTime && data.scheduleStartTime === data.scheduleEndTime) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['scheduleEndTime'], message: 'O horário de fim precisa ser diferente do de início' });
    }
    if (data.endDate && Date.parse(data.endDate) < Date.parse(data.startDate)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endDate'], message: 'Data de fim não pode ser antes da data de início' });
    }
  });

export type SavePromotionPayload = z.infer<typeof savePromotionSchema>;

export const setPromotionActiveSchema = z.object({ isActive: z.boolean() });
