import { DAYS_OF_WEEK } from '../../../shared/utils/day-of-week';
import { getRestaurantLocalTime, minutesSinceMidnight } from '../../restaurants/domain/is-restaurant-open-now';
import { IPromotion, PromotionSchedule } from './entities/promotion.entity';

/**
 * specs/0044-promocoes-produtos REQ-7/AC-6/AC-7 — "efetivamente ativa" exige os dois: o toggle
 * manual (REQ-6, `isActive`) E estar dentro da janela `[startDate, endDate]`. Fora da janela
 * (ainda não começou, ou já terminou) o produto volta ao preço base mesmo com `isActive: true`
 * — o operador não precisa lembrar de desativar manualmente ao fim da promoção.
 */
export function isPromotionCurrentlyActive(promotion: IPromotion, now: Date): boolean {
  if (!promotion.isActive) return false;
  const start = new Date(promotion.startDate);
  if (now < start) return false;
  // specs/0084 — sem endDate, a promoção nunca expira sozinha (só via isActive: false).
  if (promotion.endDate && now > new Date(promotion.endDate)) return false;
  // specs/0249 S22 — dentro da vigência, ainda precisa cair no agendamento (dia/faixa de horário).
  return isPromotionScheduledAt(promotion, now);
}

/**
 * specs/0249 S22 — a promoção vale neste instante pelo agendamento? Dia e hora sempre no fuso
 * America/Sao_Paulo (`getRestaurantLocalTime`), não importa o fuso do processo do BFF.
 *
 * - Sem `activeDays` (ou vazio) = todos os dias; sem os DOIS horários = o dia inteiro.
 * - Faixa normal (`18:00–22:00`): vale de 18:00 até 21:59 (início incluso, fim excluído — mesma
 *   convenção de `isRestaurantOpenNow`).
 * - Faixa que passa da meia-noite (`22:00–02:00`, fim < início): o trecho depois da meia-noite
 *   pertence ao dia em que a faixa COMEÇOU. Ex.: só sexta, 22:00–02:00 vale sexta 22:00–23:59 e
 *   sábado 00:00–01:59; NÃO vale sexta 00:00–01:59 (esse trecho é da faixa de quinta).
 * - Início igual ao fim é recusado na validação (`savePromotionSchema`); se chegar assim, vale o
 *   dia inteiro (trata como sem faixa).
 */
export function isPromotionScheduledAt(schedule: PromotionSchedule, instant: Date): boolean {
  const { dayOfWeek, minutes } = getRestaurantLocalTime(instant);
  const days = schedule.activeDays ?? [];
  const dayAllowed = (day: string) => days.length === 0 || days.includes(day as (typeof days)[number]);

  const { scheduleStartTime, scheduleEndTime } = schedule;
  if (!scheduleStartTime || !scheduleEndTime) return dayAllowed(dayOfWeek);

  const start = minutesSinceMidnight(scheduleStartTime);
  const end = minutesSinceMidnight(scheduleEndTime);
  if (start === end) return dayAllowed(dayOfWeek);
  if (start < end) return minutes >= start && minutes < end && dayAllowed(dayOfWeek);

  // Passa da meia-noite: antes da meia-noite é do dia de hoje; depois, da véspera.
  if (minutes >= start) return dayAllowed(dayOfWeek);
  if (minutes < end) return dayAllowed(previousDay(dayOfWeek));
  return false;
}

function previousDay(day: string): string {
  const index = DAYS_OF_WEEK.indexOf(day as (typeof DAYS_OF_WEEK)[number]);
  return DAYS_OF_WEEK[(index + DAYS_OF_WEEK.length - 1) % DAYS_OF_WEEK.length];
}

/**
 * specs/0044-promocoes-produtos REQ-2 — `price * (1 - discountPercentage / 100)`, arredondado a
 * 2 casas (mesma precisão monetária do resto do sistema, sem trabalhar em centavos inteiros
 * aqui — `Product.price`/`IProductAdditionalOption.priceDelta` já são `number` em reais).
 */
export function computePromotionalPrice(price: number, discountPercentage: number): number {
  return Math.round(price * (1 - discountPercentage / 100) * 100) / 100;
}
