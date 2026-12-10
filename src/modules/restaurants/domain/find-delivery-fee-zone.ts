import { stripAccents } from '../../../shared/utils/strip-accents';

export interface DeliveryFeeZoneLike {
  neighborhood: string;
  feeCents: number;
}

/**
 * Zona de entrega do bairro informado (comparação sem diferença de caixa, de acentos nem de espaços nas pontas —
 * specs/0275 REQ-3: "Parquelândia" e "Parquelandia" são o mesmo bairro). `undefined` quando o bairro não tem taxa
 * cadastrada.
 */
export function findDeliveryFeeZone<Zone extends DeliveryFeeZoneLike>(zones: Zone[], neighborhood: string | undefined): Zone | undefined {
  const wanted = normalizeNeighborhood(neighborhood);
  if (!wanted) return undefined;
  return zones.find((zone) => normalizeNeighborhood(zone.neighborhood) === wanted);
}

/**
 * specs/0275 REQ-2 — taxa (centavos) do bairro no modo por bairro: a da tabela; senão a "taxa dos demais bairros",
 * quando configurada. `undefined` = sem taxa (bairro vazio, ou fora da tabela sem taxa padrão) — o pedido é recusado.
 */
export function resolveNeighborhoodFeeCents(
  restaurant: { deliveryFeeZones: DeliveryFeeZoneLike[]; deliveryFeeOtherNeighborhoodsCents?: number | null },
  neighborhood: string | undefined,
): number | undefined {
  if (!normalizeNeighborhood(neighborhood)) return undefined;
  const zone = findDeliveryFeeZone(restaurant.deliveryFeeZones, neighborhood);
  if (zone) return zone.feeCents;
  return restaurant.deliveryFeeOtherNeighborhoodsCents ?? undefined;
}

function normalizeNeighborhood(value: string | undefined): string {
  return stripAccents(value ?? '').trim().toLowerCase();
}
