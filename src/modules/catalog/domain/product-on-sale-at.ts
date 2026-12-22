import { DayOfWeek } from '../../../shared/utils/day-of-week';
import { getRestaurantLocalTime, minutesSinceMidnight } from '../../restaurants/domain/is-restaurant-open-now';
import { IProduct } from './entities/product.entity';

export type ProductSaleRules = Pick<IProduct, 'activeDays' | 'scheduleStartTime' | 'scheduleEndTime'>;

/**
 * specs/0365 REQ-8 — o produto está à venda neste instante? Mesma regra do cardápio do app (`Product.isVisibleAt` e
 * `MenuCategory.isVisibleOn`): dias da semana do produto e da categoria (ausente/vazio = todos) e faixa de horário do
 * produto (só com os dois horários; início incluso, fim excluído; sem virar a meia-noite, specs/0116). Dia e hora no
 * fuso da loja (`getRestaurantLocalTime`), nunca no do processo.
 */
export function isProductOnSaleAt(product: ProductSaleRules, categoryActiveDays: DayOfWeek[] | undefined, instant: Date): boolean {
  const { dayOfWeek, minutes } = getRestaurantLocalTime(instant);
  const allows = (days: DayOfWeek[] | undefined) => !days || days.length === 0 || days.includes(dayOfWeek);
  if (!allows(product.activeDays) || !allows(categoryActiveDays)) return false;
  if (product.scheduleStartTime && product.scheduleEndTime) {
    return minutes >= minutesSinceMidnight(product.scheduleStartTime) && minutes < minutesSinceMidnight(product.scheduleEndTime);
  }
  return true;
}
