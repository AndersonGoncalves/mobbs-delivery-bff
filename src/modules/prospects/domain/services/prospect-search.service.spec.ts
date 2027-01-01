import { PlacesLimitReachedError, placesUsagePeriod, prospectSearchCacheKey } from '../places-search-limits';
import { IPlacesUsageRepository } from '../repositories/places-usage.repository.interface';
import { CachedProspectSearch, IProspectSearchCacheRepository } from '../repositories/prospect-search-cache.repository.interface';
import { IPlacesSearchService, PlacesSearchResultItem } from './i-places-search.service';
import { ProspectSearchService } from './prospect-search.service';

const item = (placeId: string): PlacesSearchResultItem => ({ placeId, name: placeId, phone: '(85) 98640-4604', latitude: -3.73, longitude: -38.52 });

const input = { category: 'pizzaria', latitude: -3.73012, longitude: -38.52049, radiusMeters: 3000, query: 'Pizzaria', placesType: 'pizza_restaurant' };

function setup(options: { dayUsed?: number; monthUsed?: number; cached?: Record<string, CachedProspectSearch> } = {}) {
  let dayUsed = options.dayUsed ?? 0;
  let monthUsed = options.monthUsed ?? 0;
  const cache = new Map(Object.entries(options.cached ?? {}));
  const usageRepository: IPlacesUsageRepository = {
    getUsage: jest.fn(async () => ({ dayUsed, monthUsed })),
    add: jest.fn(async (_period, calls: number) => {
      dayUsed += calls;
      monthUsed += calls;
    }),
  };
  const cacheRepository: IProspectSearchCacheRepository = {
    find: jest.fn(async (key: string) => cache.get(key) ?? null),
    save: jest.fn(async (key: string, entry) => {
      const saved = { ...entry, createdAt: '2027-01-01T15:00:00.000Z' };
      cache.set(key, saved);
      return saved;
    }),
  };
  const placesSearchService: IPlacesSearchService = {
    searchArea: jest.fn(async (_input, onGoogleCall) => {
      for (let call = 0; call < 3; call += 1) await onGoogleCall();
      return { items: [item('a'), item('b')], isFull: true };
    }),
    searchQuadrants: jest.fn(async (_input, onGoogleCall) => {
      for (let call = 0; call < 12; call += 1) await onGoogleCall();
      return [item('b'), item('c')];
    }),
  };
  const service = new ProspectSearchService(placesSearchService, cacheRepository, usageRepository, { daily: 30, monthly: 900 }, () => new Date('2027-01-01T15:00:00Z'));
  return { service, placesSearchService, cacheRepository, usageRepository, cache };
}

describe('ProspectSearchService (specs/0395-prospeccao-sem-custo-google)', () => {
  it('conta por dia e mês no fuso de Brasília (02h UTC ainda é o dia anterior)', () => {
    expect(placesUsagePeriod(new Date('2027-02-01T02:00:00Z'))).toEqual({ day: '2027-01-31', month: '2027-01' });
  });

  it('D1: chave com o ponto arredondado em 3 casas (~100 m), raio, ramo e tipo de busca', () => {
    expect(prospectSearchCacheKey(input, 'area')).toBe('pizzaria|-3.730|-38.520|3000|area');
    expect(prospectSearchCacheKey({ ...input, latitude: -3.73049 }, 'area')).toBe(prospectSearchCacheKey(input, 'area'));
    expect(prospectSearchCacheKey(input, 'quadrants')).not.toBe(prospectSearchCacheKey(input, 'area'));
  });

  it('busca nova: vai à Google, conta as chamadas, guarda e devolve o saldo', async () => {
    const { service, placesSearchService, cacheRepository } = setup({ dayUsed: 2, monthUsed: 100 });

    const result = await service.search(input);

    expect(placesSearchService.searchArea).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ items: [item('a'), item('b')], isFull: true, usage: { dayUsed: 5, dayLimit: 30, monthUsed: 103, monthLimit: 900 } });
    expect(result.items.every((found) => found.phone)).toBe(true);
    expect(cacheRepository.save).toHaveBeenCalledWith(prospectSearchCacheKey(input, 'area'), { items: result.items, isFull: true });
  });

  it('AC-1: a mesma busca repetida vem do guardado, sem chamar a Google e sem mudar o contador', async () => {
    const { service, placesSearchService, usageRepository } = setup();
    await service.search(input);

    const again = await service.search({ ...input, latitude: -3.7304 });

    expect(placesSearchService.searchArea).toHaveBeenCalledTimes(1);
    expect(usageRepository.add).toHaveBeenCalledTimes(3);
    expect(again).toMatchObject({ cachedAt: '2027-01-01T15:00:00.000Z', usage: { dayUsed: 3 } });
    expect(again.items[0].phone).toBe('(85) 98640-4604');
  });

  it('AC-2: refresh vai à Google de novo e substitui o guardado', async () => {
    const { service, placesSearchService, cacheRepository } = setup();
    await service.search(input);

    const refreshed = await service.search(input, { refresh: true });

    expect(placesSearchService.searchArea).toHaveBeenCalledTimes(2);
    expect(cacheRepository.save).toHaveBeenCalledTimes(2);
    expect(refreshed.cachedAt).toBeUndefined();
    expect(refreshed.usage.dayUsed).toBe(6);
  });

  it('AC-3/REQ-2: expand busca os quadrantes e soma à área guardada, sem repetir', async () => {
    const { service, placesSearchService } = setup();
    await service.search(input);

    const more = await service.search(input, { expand: true });

    expect(placesSearchService.searchQuadrants).toHaveBeenCalledTimes(1);
    expect(more.items.map((found) => found.placeId)).toEqual(['a', 'b', 'c']);
    expect(more).toMatchObject({ isFull: false, usage: { dayUsed: 15 } });
  });

  it('AC-4: sem saldo no dia para a busca inteira, não chama a Google', async () => {
    const { service, placesSearchService } = setup({ dayUsed: 28 });

    await expect(service.search(input)).rejects.toMatchObject({ period: 'day', message: expect.stringContaining('28 de 30') });
    expect(placesSearchService.searchArea).not.toHaveBeenCalled();
  });

  it('AC-4: "buscar mais" precisa de 12 chamadas livres no dia', async () => {
    const { service, placesSearchService } = setup({ dayUsed: 20 });

    await expect(service.search(input, { expand: true })).rejects.toBeInstanceOf(PlacesLimitReachedError);
    expect(placesSearchService.searchQuadrants).not.toHaveBeenCalled();
  });

  it('AC-5: limite do mês atingido bloqueia em qualquer dia', async () => {
    const { service, placesSearchService } = setup({ dayUsed: 0, monthUsed: 899 });

    await expect(service.search(input)).rejects.toMatchObject({ period: 'month', message: expect.stringContaining('dia 1º') });
    expect(placesSearchService.searchArea).not.toHaveBeenCalled();
  });

  it('o guardado continua disponível mesmo com o limite do dia atingido', async () => {
    const key = prospectSearchCacheKey(input, 'area');
    const { service } = setup({ dayUsed: 30, cached: { [key]: { items: [item('a')], isFull: false, createdAt: '2026-12-20T10:00:00.000Z' } } });

    await expect(service.search(input)).resolves.toMatchObject({ cachedAt: '2026-12-20T10:00:00.000Z', items: [item('a')] });
  });
});
