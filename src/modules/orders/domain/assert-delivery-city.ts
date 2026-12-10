import { BadRequestError } from 'restify-errors';

import { stripAccents } from '../../../shared/utils/strip-accents';

function normalizeCity(city: string): string {
  return stripAccents(city).trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * specs/0249 S46 — com taxa fixa (ou grátis) não há tabela de bairros limitando a área: o pedido de
 * entrega só é aceito na cidade da loja ou numa das "cidades atendidas" configuradas na retaguarda.
 * Sem `deliveryCity` (versão antiga do app) ou sem cidade nenhuma conhecida da loja, não bloqueia.
 * Por bairro, quem limita a área continua sendo `deliveryFeeZones` — exceto com a "taxa dos demais bairros"
 * (specs/0275 REQ-4): aí qualquer bairro tem taxa, então a cidade volta a valer como limite.
 */
export function assertDeliveryCityServed(
  restaurant: { deliveryFeeMode: string; address?: { city?: string }; servedCities?: string[]; deliveryFeeOtherNeighborhoodsCents?: number | null },
  payload: { orderType: string; deliveryCity?: string },
): void {
  const zonesLimitArea = restaurant.deliveryFeeMode === 'byNeighborhood' && restaurant.deliveryFeeOtherNeighborhoodsCents == null;
  if (payload.orderType !== 'delivery' || zonesLimitArea || !payload.deliveryCity?.trim()) return;
  const served = [restaurant.address?.city, ...(restaurant.servedCities ?? [])].filter((city): city is string => !!city?.trim());
  if (served.length === 0) return;
  if (served.some((city) => normalizeCity(city) === normalizeCity(payload.deliveryCity!))) return;
  throw new BadRequestError(`Não entregamos em ${payload.deliveryCity.trim()}. Entregamos em: ${served.join(', ')}.`);
}
