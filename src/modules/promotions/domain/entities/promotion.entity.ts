/**
 * specs/0044-promocoes-produtos REQ-1/REQ-7 — desconto percentual sobre um ou mais produtos, com
 * janela de vigência (`startDate`/`endDate`) e toggle manual (`isActive`, REQ-6) independente
 * dela — os dois precisam valer ao mesmo tempo pra promoção estar "efetivamente ativa"
 * (`isPromotionCurrentlyActive`, `promotion-pricing.ts`). `startDate`/`endDate` como `string`
 * (ISO), mesmo padrão de `ICoupon.validFrom`/`validUntil`.
 *
 * `endDate` opcional (`specs/0084`) — `undefined` = promoção sem data de fim determinada, só
 * termina quando o operador desligar `isActive` manualmente ou apagar a promoção.
 */
import { DayOfWeek } from '../../../../shared/utils/day-of-week';

/**
 * specs/0249 S22 — agendamento opcional dentro da vigência: dias da semana e UMA faixa de horário
 * (`HH:MM`, fuso America/Sao_Paulo). Regra em `isPromotionScheduledAt` (`promotion-pricing.ts`).
 * Promoção antiga, sem estes campos, vale todos os dias o dia inteiro (como antes).
 */
export interface PromotionSchedule {
  /** Ausente/vazio = todos os dias. */
  activeDays?: DayOfWeek[];
  /** Só vale com os dois horários; ausentes = o dia inteiro. `scheduleEndTime < scheduleStartTime`
   * = a faixa passa da meia-noite (ex.: 22:00–02:00). */
  scheduleStartTime?: string;
  scheduleEndTime?: string;
}

export interface IPromotion extends PromotionSchedule {
  id: string;
  restaurantId: string;
  name: string;
  discountPercentage: number;
  productIds: string[];
  isActive: boolean;
  startDate: string;
  endDate?: string;
  createdAt: string;
}
