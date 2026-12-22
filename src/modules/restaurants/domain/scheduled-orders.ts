import { IBusinessHours, IRestaurant, IScheduledOrdersSettings } from './entities/restaurant.entity';
import { isRestaurantOpenNow, minutesSinceMidnight } from './is-restaurant-open-now';
import { isProductOnSaleAt, ProductSaleRules } from '../../catalog/domain/product-on-sale-at';
import { DayOfWeek } from '../../../shared/utils/day-of-week';

/**
 * specs/0360 — pedidos agendados: valores padrão, lista de horários oferecidos (REQ-4/REQ-5) e conferência do horário
 * enviado no pedido (REQ-11). Tudo no fuso da loja (America/Sao_Paulo), nunca no do processo (o container roda em UTC —
 * ver o comentário de `isRestaurantOpenNow`).
 */

export const RESTAURANT_TIMEZONE = 'America/Sao_Paulo';

/** specs/0360 REQ-1/REQ-22 — valores ao ligar (AC-16: "Quando imprimir" vem 1 hora antes). */
export const DEFAULT_SCHEDULED_ORDERS: IScheduledOrdersSettings = {
  enabled: false,
  mode: 'optional',
  minAdvanceMinutes: 60,
  maxDaysAhead: 7,
  slotIntervalMinutes: 30,
  allowWhenClosed: true,
  printTiming: 'beforeTime',
  printMinutesBefore: 60,
};

export function normalizeScheduledOrders(value?: Partial<IScheduledOrdersSettings> | null): IScheduledOrdersSettings {
  return { ...DEFAULT_SCHEDULED_ORDERS, ...(value ?? {}) };
}

export function isSchedulingEnabled(restaurant: Pick<IRestaurant, 'scheduledOrders'>): boolean {
  return restaurant.scheduledOrders?.enabled === true;
}

const DAY_KEYS: IBusinessHours['dayOfWeek'][] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_SHORT_LABELS = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];

const localPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: RESTAURANT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(instant: Date): LocalParts {
  const parts = localPartsFormatter.formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)!.value);
  // Quirk do ICU: meia-noite vem como "24" com `hour12: false`.
  return { year: read('year'), month: read('month'), day: read('day'), hour: read('hour') % 24, minute: read('minute'), second: read('second') };
}

/** Diferença (ms) entre o relógio da loja e o UTC naquele instante (negativa no Brasil: -3 h). */
function timezoneOffsetMs(instant: Date): number {
  const parts = localParts(instant);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Data local da loja ("AAAA-MM-DD") de um instante. */
export function localDateKey(instant: Date): string {
  const { year, month, day } = localParts(instant);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Instante (UTC) de uma data local da loja + minutos desde a meia-noite local. */
export function localDateTimeToInstant(dateKey: string, minutes: number): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  const wallClockAsUtc = Date.UTC(year, month - 1, day, 0, minutes);
  const firstGuess = wallClockAsUtc - timezoneOffsetMs(new Date(wallClockAsUtc));
  // Segunda passada cobre uma eventual mudança de fuso entre o palpite e o horário certo.
  return new Date(wallClockAsUtc - timezoneOffsetMs(new Date(firstGuess)));
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function dayIndexOf(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** "qua., 22/12" */
export function dateKeyLabel(dateKey: string): string {
  const [, month, day] = dateKey.split('-');
  return `${DAY_SHORT_LABELS[dayIndexOf(dateKey)]}, ${day}/${month}`;
}

export interface SchedulingSlot {
  /** Início da janela (ISO, UTC) — é o valor enviado em `scheduledFor`. */
  start: string;
  end: string;
  /** "12:00" */
  label: string;
  /** "12:30" */
  endLabel: string;
}

export interface SchedulingDay {
  date: string;
  label: string;
  slots: SchedulingSlot[];
}

/**
 * specs/0360 REQ-4/REQ-5/REQ-8 — horários oferecidos ao cliente: de `openTime` até `closeTime` de cada dia, no
 * intervalo configurado (contado a partir da abertura), a partir de agora + antecedência, até `maxDaysAhead` dias.
 * Dias fechados ou sem horário livre ficam de fora. Com a loja fechada agora e sem "aceitar com a loja fechada",
 * não há horários (o app mantém o bloqueio de hoje).
 */
export function buildSchedulingSlots(
  restaurant: Pick<IRestaurant, 'isActive' | 'businessHours' | 'scheduledOrders'>,
  now: Date = new Date(),
): SchedulingDay[] {
  if (!isSchedulingEnabled(restaurant)) return [];
  const settings = normalizeScheduledOrders(restaurant.scheduledOrders);
  if (!settings.allowWhenClosed && !isRestaurantOpenNow(restaurant, now)) return [];

  const earliest = now.getTime() + settings.minAdvanceMinutes * 60_000;
  const today = localDateKey(now);
  const days: SchedulingDay[] = [];
  for (let offset = 0; offset <= settings.maxDaysAhead; offset += 1) {
    const dateKey = addDaysToDateKey(today, offset);
    const hours = restaurant.businessHours.find((day) => day.dayOfWeek === DAY_KEYS[dayIndexOf(dateKey)]);
    if (!hours || hours.isClosed || !hours.openTime || !hours.closeTime) continue;
    const open = minutesSinceMidnight(hours.openTime);
    const close = minutesSinceMidnight(hours.closeTime);
    const slots: SchedulingSlot[] = [];
    for (let start = open; start < close; start += settings.slotIntervalMinutes) {
      const startInstant = localDateTimeToInstant(dateKey, start);
      if (startInstant.getTime() < earliest) continue;
      const end = Math.min(start + settings.slotIntervalMinutes, close);
      slots.push({
        start: startInstant.toISOString(),
        end: localDateTimeToInstant(dateKey, end).toISOString(),
        label: hhmm(start),
        endLabel: hhmm(end),
      });
    }
    if (slots.length > 0) days.push({ date: dateKey, label: dateKeyLabel(dateKey), slots });
  }
  return days;
}

/** specs/0360 REQ-11 — o horário enviado tem que ser um dos oferecidos agora. */
export function findSchedulingSlot(
  restaurant: Pick<IRestaurant, 'isActive' | 'businessHours' | 'scheduledOrders'>,
  scheduledFor: Date,
  now: Date = new Date(),
): SchedulingSlot | undefined {
  const target = scheduledFor.getTime();
  for (const day of buildSchedulingSlots(restaurant, now)) {
    const slot = day.slots.find((candidate) => new Date(candidate.start).getTime() === target);
    if (slot) return slot;
  }
  return undefined;
}

/** "22/12 12:00" no fuso da loja — cupom, WhatsApp e etiquetas. */
export function formatScheduledFor(scheduledFor: string | Date): string {
  const parts = localParts(new Date(scheduledFor));
  return `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')} ${hhmm(parts.hour * 60 + parts.minute)}`;
}

/** specs/0365 REQ-9 — produto da sacola com as regras de venda (do produto e da categoria). */
export interface ProductOnSaleRules extends ProductSaleRules {
  categoryActiveDays?: DayOfWeek[];
}

/**
 * specs/0365 REQ-7/REQ-9 — só os horários em que **todos** os produtos estão à venda (dia da semana e faixa de
 * horário, no início da janela — o mesmo instante gravado em `scheduledFor` e conferido no `POST /orders`). Dia sem
 * nenhum horário sobrando sai da lista.
 */
export function filterSchedulingDaysForProducts(days: SchedulingDay[], products: ProductOnSaleRules[]): SchedulingDay[] {
  if (products.length === 0) return days;
  return days
    .map((day) => ({
      ...day,
      slots: day.slots.filter((slot) => products.every((product) => isProductOnSaleAt(product, product.categoryActiveDays, new Date(slot.start)))),
    }))
    .filter((day) => day.slots.length > 0);
}
