/**
 * QA B15/B20 (04/12/2026) — o servidor roda em UTC: `getHours()`/`toISOString()` saíam 3 horas à frente
 * no cupom impresso e na NFC-e. Tudo que é mostrado ou enviado como horário da loja passa por aqui, no fuso
 * de Brasília (o mesmo de `cashRegisterDate`/`is-restaurant-open-now`; Fortaleza e Brasília têm o mesmo
 * horário, sem horário de verão).
 */
export const BRASILIA_TIME_ZONE = 'America/Sao_Paulo';

const PARTS_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: BRASILIA_TIME_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function brasiliaParts(value: string | Date): Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', string> {
  const parts = PARTS_FORMAT.formatToParts(new Date(value));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)!.value;
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** "04/12/2026 07:30" (ou "04/12/2026 07:30:15" com `seconds`), no horário de Brasília. */
export function formatBrasiliaDateTime(value: string | Date, options: { seconds?: boolean } = {}): string {
  const p = brasiliaParts(value);
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}${options.seconds ? `:${p.second}` : ''}`;
}

/** "2026-12-04T12:42:11-03:00" — o mesmo instante, escrito no horário de Brasília (Brasil sem horário de verão). */
export function toBrasiliaIsoString(value: string | Date): string {
  const p = brasiliaParts(value);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}-03:00`;
}
