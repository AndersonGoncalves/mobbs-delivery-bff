import { fetchWithTimeout } from '../../../shared/utils/fetch-with-timeout';

/**
 * specs/0307-integracao-lalamove Q-8 — a Lalamove exige latitude/longitude em cada parada e o mobbs
 * guarda só endereço em texto. Geocodifica com a Geocoding API do Google, usando a chave que o
 * painel da plataforma já usa (`GOOGLE_PLACES_API_KEY`, specs/0123). Sem chave ou sem resultado →
 * `null`, e quem chama mostra "Não foi possível localizar o endereço" (REQ-11).
 */
export interface GeoPoint {
  lat: number;
  lng: number;
  formattedAddress?: string;
}

export interface IGeocodingService {
  geocode(address: string): Promise<GeoPoint | null>;
}

interface GoogleGeocodeResponse {
  status: string;
  results?: Array<{ formatted_address?: string; geometry?: { location?: { lat: number; lng: number } } }>;
}

export class GoogleGeocodingService implements IGeocodingService {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly fetchImpl: typeof fetchWithTimeout = fetchWithTimeout,
  ) {}

  async geocode(address: string): Promise<GeoPoint | null> {
    if (!this.apiKey || !address.trim()) return null;
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&region=br&language=pt-BR&key=${encodeURIComponent(this.apiKey)}`;
    try {
      const response = await this.fetchImpl(url);
      if (!response.ok) return null;
      const body = (await response.json()) as GoogleGeocodeResponse;
      const first = body.results?.[0];
      const location = first?.geometry?.location;
      if (body.status !== 'OK' || !location) return null;
      return { lat: location.lat, lng: location.lng, formattedAddress: first?.formatted_address };
    } catch (error) {
      console.error('[lalamove-integration] falha ao geocodificar endereço:', error instanceof Error ? error.message : error);
      return null;
    }
  }
}
