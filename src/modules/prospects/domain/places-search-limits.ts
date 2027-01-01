/**
 * specs/0395-prospeccao-sem-custo-google — limites próprios de chamadas à Google Places API e chave do
 * resultado guardado. A busca com telefone cai no SKU "Text Search Enterprise" (1.000 grátis/mês); o BFF
 * para antes disso (REQ-3).
 */

/** Chamadas que cada tipo de busca pode gastar: área inteira (3 páginas) e os 4 quadrantes (4 × 3). */
export const AREA_SEARCH_MAX_CALLS = 3;
export const QUADRANTS_SEARCH_MAX_CALLS = 12;

export type PlacesSearchScope = 'area' | 'quadrants';

export interface PlacesUsage {
  dayUsed: number;
  dayLimit: number;
  monthUsed: number;
  monthLimit: number;
}

/** REQ-3 — o limite do dia ou do mês não comporta a próxima busca; nada foi enviado à Google. */
export class PlacesLimitReachedError extends Error {
  constructor(
    readonly period: 'day' | 'month',
    readonly usage: PlacesUsage,
  ) {
    super(
      period === 'day'
        ? `Limite de buscas do dia atingido: ${usage.dayUsed} de ${usage.dayLimit}. Volta a liberar amanhã.`
        : `Limite de buscas do mês atingido: ${usage.monthUsed} de ${usage.monthLimit}. Volta a liberar no dia 1º.`,
    );
    this.name = 'PlacesLimitReachedError';
  }
}

/** REQ-5 — a Google respondeu 429/RESOURCE_EXHAUSTED (cota diária do Console acabou). */
export class PlacesGoogleQuotaError extends Error {
  constructor() {
    super('A cota diária da Google acabou. Volta a liberar amanhã.');
    this.name = 'PlacesGoogleQuotaError';
  }
}

/** Dia (`AAAA-MM-DD`) e mês (`AAAA-MM`) no fuso de Brasília — o contador zera à meia-noite daqui. */
export function placesUsagePeriod(now: Date): { day: string; month: string } {
  const day = now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  return { day, month: day.slice(0, 7) };
}

/** D1 — mesmo ramo, mesmo ponto arredondado em 3 casas (~100 m), mesmo raio e mesmo tipo de busca. */
export function prospectSearchCacheKey(
  input: { category: string; latitude: number; longitude: number; radiusMeters: number },
  scope: PlacesSearchScope,
): string {
  return [input.category, input.latitude.toFixed(3), input.longitude.toFixed(3), Math.round(input.radiusMeters), scope].join('|');
}
