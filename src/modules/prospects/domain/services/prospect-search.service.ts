import {
  AREA_SEARCH_MAX_CALLS,
  PlacesLimitReachedError,
  PlacesSearchScope,
  PlacesUsage,
  QUADRANTS_SEARCH_MAX_CALLS,
  placesUsagePeriod,
  prospectSearchCacheKey,
} from '../places-search-limits';
import { IPlacesUsageRepository } from '../repositories/places-usage.repository.interface';
import { IProspectSearchCacheRepository } from '../repositories/prospect-search-cache.repository.interface';
import { IPlacesSearchService, PlacesSearchInput, PlacesSearchResultItem } from './i-places-search.service';

export interface ProspectSearchInput extends PlacesSearchInput {
  /** `ProspectCategory.value` — entra na chave do resultado guardado. */
  category: string;
}

export interface ProspectSearchResult {
  items: PlacesSearchResultItem[];
  isFull: boolean;
  /** REQ-1 — preenchido quando veio do resultado guardado (sem custo). */
  cachedAt?: string;
  usage: PlacesUsage;
}

/**
 * specs/0395-prospeccao-sem-custo-google — a Prospecção dentro da faixa grátis da Google: resultado guardado
 * (REQ-1), quadrantes só sob pedido (REQ-2) e limite próprio do dia/mês (REQ-3). O telefone continua vindo
 * em todos os resultados (REQ-6) — a economia vem só daqui.
 */
export class ProspectSearchService {
  constructor(
    private readonly placesSearchService: IPlacesSearchService,
    private readonly cacheRepository: IProspectSearchCacheRepository,
    private readonly usageRepository: IPlacesUsageRepository,
    private readonly limits: { daily: number; monthly: number },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getUsage(): Promise<PlacesUsage> {
    const { dayUsed, monthUsed } = await this.usageRepository.getUsage(placesUsagePeriod(this.now()));
    return { dayUsed, dayLimit: this.limits.daily, monthUsed, monthLimit: this.limits.monthly };
  }

  async search(input: ProspectSearchInput, options: { refresh?: boolean; expand?: boolean } = {}): Promise<ProspectSearchResult> {
    const scope: PlacesSearchScope = options.expand ? 'quadrants' : 'area';
    const key = prospectSearchCacheKey(input, scope);

    if (!options.refresh) {
      const cached = await this.cacheRepository.find(key);
      if (cached) return { items: cached.items, isFull: cached.isFull, cachedAt: cached.createdAt, usage: await this.getUsage() };
    }

    await this.ensureAvailable(scope === 'area' ? AREA_SEARCH_MAX_CALLS : QUADRANTS_SEARCH_MAX_CALLS);
    const period = placesUsagePeriod(this.now());
    const onGoogleCall = () => this.usageRepository.add(period, 1);

    let items: PlacesSearchResultItem[];
    let isFull: boolean;
    if (scope === 'area') {
      ({ items, isFull } = await this.placesSearchService.searchArea(input, onGoogleCall));
    } else {
      // "Buscar mais": soma os quadrantes ao que a área já trouxe (guardado), sem repetir estabelecimento.
      const quadrantItems = await this.placesSearchService.searchQuadrants(input, onGoogleCall);
      const area = await this.cacheRepository.find(prospectSearchCacheKey(input, 'area'));
      items = [...new Map([...(area?.items ?? []), ...quadrantItems].map((item) => [item.placeId, item])).values()];
      isFull = false;
    }

    await this.cacheRepository.save(key, { items, isFull });
    return { items, isFull, usage: await this.getUsage() };
  }

  private async ensureAvailable(calls: number): Promise<void> {
    const usage = await this.getUsage();
    if (usage.dayUsed + calls > usage.dayLimit) throw new PlacesLimitReachedError('day', usage);
    if (usage.monthUsed + calls > usage.monthLimit) throw new PlacesLimitReachedError('month', usage);
  }
}
