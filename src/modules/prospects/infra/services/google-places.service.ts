import { IPlacesSearchService, PlacesSearchInput, PlacesSearchResultItem } from '../../domain/services/i-places-search.service';
import { fetchWithTimeout } from '../../../../shared/utils/fetch-with-timeout';

const SEARCH_TEXT_URL = 'https://places.googleapis.com/v1/places:searchText';

/** Só os campos usados por `PlacesSearchResultItem` — `X-Goog-FieldMask` pede explicitamente
 * cada um, nunca `*` (a cobrança depende dos campos pedidos). */
const FIELD_MASK =
  'nextPageToken,places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.location,places.rating';

/** Limites da Google: 20 por página e 3 páginas (60) por busca. */
const PAGE_SIZE = 20;
const MAX_PAGES = 3;

const METERS_PER_DEGREE = 111_320;

interface GooglePlaceApiItem {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  rating?: number;
  location?: { latitude?: number; longitude?: number };
}

interface GooglePlacesApiResponse {
  places?: GooglePlaceApiItem[];
  nextPageToken?: string;
}

interface Area {
  south: number;
  west: number;
  north: number;
  east: number;
}

function areaAround({ latitude, longitude, radiusMeters }: PlacesSearchInput): Area {
  const deltaLat = radiusMeters / METERS_PER_DEGREE;
  const deltaLng = radiusMeters / (METERS_PER_DEGREE * Math.max(0.01, Math.cos((latitude * Math.PI) / 180)));
  return {
    south: Math.max(-90, latitude - deltaLat),
    north: Math.min(90, latitude + deltaLat),
    west: Math.max(-180, longitude - deltaLng),
    east: Math.min(180, longitude + deltaLng),
  };
}

function quadrantsOf({ south, west, north, east }: Area, { latitude, longitude }: PlacesSearchInput): Area[] {
  return [
    { south, west, north: latitude, east: longitude },
    { south, west: longitude, north: latitude, east },
    { south: latitude, west, north, east: longitude },
    { south: latitude, west: longitude, north, east },
  ];
}

/** A Google só restringe por retângulo: tira o que caiu nos cantos, fora do raio escolhido. */
function isWithinRadius(item: PlacesSearchResultItem, { latitude, longitude, radiusMeters }: PlacesSearchInput): boolean {
  const deltaY = (item.latitude - latitude) * METERS_PER_DEGREE;
  const deltaX = (item.longitude - longitude) * METERS_PER_DEGREE * Math.cos((latitude * Math.PI) / 180);
  return Math.hypot(deltaX, deltaY) <= radiusMeters;
}

/**
 * specs/0123 REQ-5/REQ-8, specs/0247 REQ-12 — Google Places API (New), `places:searchText`. O
 * `searchNearby` usado antes para em 20 resultados e não tem próxima página. Aqui: até 60 na área
 * toda; se vier cheia, repete nos 4 quadrantes (até 300 no total, no máximo 15 chamadas, que são
 * cobradas uma a uma pela Google).
 */
export class GooglePlacesService implements IPlacesSearchService {
  constructor(private readonly apiKey: string | undefined) {}

  async searchNearby(input: PlacesSearchInput): Promise<PlacesSearchResultItem[]> {
    if (!this.apiKey) {
      throw new Error('GOOGLE_PLACES_API_KEY não configurada — prospecção indisponível até a chave ser definida.');
    }

    const area = areaAround(input);
    const { items, isFull } = await this.searchArea(input, area);
    const found = [...items];
    if (isFull) {
      const quadrants = await Promise.allSettled(quadrantsOf(area, input).map((quadrant) => this.searchArea(input, quadrant)));
      for (const quadrant of quadrants) {
        // Já há resultado para mostrar: um quadrante que falhou não derruba a busca.
        if (quadrant.status === 'fulfilled') found.push(...quadrant.value.items);
        else console.error('[prospects] falha buscando um quadrante na Google Places API:', quadrant.reason);
      }
    }

    const byPlaceId = new Map(found.filter((item) => isWithinRadius(item, input)).map((item) => [item.placeId, item]));
    return [...byPlaceId.values()];
  }

  /** `isFull`: a Google devolveu as 3 páginas — pode haver mais estabelecimentos nesta área. */
  private async searchArea(input: PlacesSearchInput, area: Area): Promise<{ items: PlacesSearchResultItem[]; isFull: boolean }> {
    const items: PlacesSearchResultItem[] = [];
    let pageToken: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let data: GooglePlacesApiResponse;
      try {
        data = await this.fetchPage(input, area, pageToken);
      } catch (error) {
        if (page === 1) throw error;
        console.error(`[prospects] falha na página ${page} da Google Places API:`, error);
        return { items, isFull: false };
      }
      items.push(...this.toItems(data));
      pageToken = data.nextPageToken;
      if (!pageToken) return { items, isFull: page === MAX_PAGES && (data.places ?? []).length === PAGE_SIZE };
    }
    return { items, isFull: true };
  }

  private async fetchPage(input: PlacesSearchInput, area: Area, pageToken?: string): Promise<GooglePlacesApiResponse> {
    const response = await fetchWithTimeout(SEARCH_TEXT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': this.apiKey!,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery: input.query,
        languageCode: 'pt-BR',
        ...(input.placesType ? { includedType: input.placesType, strictTypeFiltering: true } : {}),
        pageSize: PAGE_SIZE,
        locationRestriction: {
          rectangle: {
            low: { latitude: area.south, longitude: area.west },
            high: { latitude: area.north, longitude: area.east },
          },
        },
        ...(pageToken ? { pageToken } : {}),
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`Google Places API respondeu ${response.status}: ${body}`);
    }
    return (await response.json()) as GooglePlacesApiResponse;
  }

  private toItems(data: GooglePlacesApiResponse): PlacesSearchResultItem[] {
    return (data.places ?? [])
      .filter((place) => place.location?.latitude !== undefined && place.location?.longitude !== undefined)
      .map((place) => ({
        placeId: place.id,
        name: place.displayName?.text ?? '',
        address: place.formattedAddress,
        phone: place.nationalPhoneNumber,
        rating: place.rating,
        latitude: place.location!.latitude!,
        longitude: place.location!.longitude!,
      }));
  }
}
