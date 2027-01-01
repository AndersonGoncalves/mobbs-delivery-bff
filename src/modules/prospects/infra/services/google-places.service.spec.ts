import { PlacesGoogleQuotaError } from '../../domain/places-search-limits';
import { GooglePlacesService } from './google-places.service';

function mockFetchOnce(response: { ok: boolean; status?: number; json?: unknown; text?: string }) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status ?? (response.ok ? 200 : 500),
    json: async () => response.json,
    text: async () => response.text ?? '',
  }) as unknown as typeof fetch;
}

const onGoogleCall = () => jest.fn().mockResolvedValue(undefined);

describe('GooglePlacesService (specs/0123-prospeccao-restaurantes-google-maps)', () => {
  const baseInput = { latitude: -3.73, longitude: -38.52, radiusMeters: 5000, query: 'Pizzaria', placesType: 'pizza_restaurant' };

  it('REQ-8: sem API key configurada, lança erro claro sem tentar chamar a API', async () => {
    const service = new GooglePlacesService(undefined);
    global.fetch = jest.fn();

    await expect(service.searchArea(baseInput, onGoogleCall())).rejects.toThrow('GOOGLE_PLACES_API_KEY');
    await expect(service.searchQuadrants(baseInput, onGoogleCall())).rejects.toThrow('GOOGLE_PLACES_API_KEY');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('REQ-5: monta o corpo da requisição certo (texto, tipo, área) e mapeia a resposta com o telefone', async () => {
    mockFetchOnce({
      ok: true,
      json: {
        places: [
          {
            id: 'place-1',
            displayName: { text: 'Pizzaria do João' },
            formattedAddress: 'Rua A, 123',
            nationalPhoneNumber: '(85) 98640-4604',
            location: { latitude: -3.73, longitude: -38.52 },
          },
        ],
      },
    });
    const service = new GooglePlacesService('fake-key');

    const result = await service.searchArea(baseInput, onGoogleCall());

    expect(result).toEqual({
      items: [{ placeId: 'place-1', name: 'Pizzaria do João', address: 'Rua A, 123', phone: '(85) 98640-4604', latitude: -3.73, longitude: -38.52 }],
      isFull: false,
    });
    const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://places.googleapis.com/v1/places:searchText');
    expect(options.headers['X-Goog-Api-Key']).toBe('fake-key');
    const body = JSON.parse(options.body);
    expect(body).toMatchObject({ textQuery: 'Pizzaria', includedType: 'pizza_restaurant', strictTypeFiltering: true, pageSize: 20 });
    const { low, high } = body.locationRestriction.rectangle;
    expect(low.latitude).toBeCloseTo(-3.775, 3);
    expect(high.latitude).toBeCloseTo(-3.685, 3);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('specs/0395 AC-8: pede o telefone e não pede a nota', async () => {
    mockFetchOnce({ ok: true, json: {} });

    await new GooglePlacesService('k').searchArea(baseInput, onGoogleCall());

    const fieldMask: string = (global.fetch as jest.Mock).mock.calls[0][1].headers['X-Goog-FieldMask'];
    expect(fieldMask.split(',')).toContain('places.nationalPhoneNumber');
    expect(fieldMask).not.toContain('rating');
  });

  it('REQ-5: resposta sem "places" (nenhum resultado) vira lista vazia, não erro', async () => {
    mockFetchOnce({ ok: true, json: {} });

    const result = await new GooglePlacesService('fake-key').searchArea(baseInput, onGoogleCall());

    expect(result).toEqual({ items: [], isFull: false });
  });

  it('REQ-8: resposta de erro HTTP da Google lança com o status', async () => {
    mockFetchOnce({ ok: false, status: 403, text: 'PERMISSION_DENIED' });

    await expect(new GooglePlacesService('fake-key').searchArea(baseInput, onGoogleCall())).rejects.toThrow('403');
  });

  it('specs/0395 REQ-5: 429/RESOURCE_EXHAUSTED da Google vira PlacesGoogleQuotaError', async () => {
    mockFetchOnce({ ok: false, status: 429, text: '{"error":{"status":"RESOURCE_EXHAUSTED"}}' });

    await expect(new GooglePlacesService('k').searchArea(baseInput, onGoogleCall())).rejects.toBeInstanceOf(PlacesGoogleQuotaError);
  });

  describe('specs/0247 / specs/0395 REQ-2', () => {
    const input = { latitude: -5.8, longitude: -35.2, radiusMeters: 10000, query: 'Pizzaria', placesType: 'pizza_restaurant' };
    const place = (id: string, latitude = -5.8, longitude = -35.2) => ({ id, displayName: { text: id }, location: { latitude, longitude } });
    const page = (prefix: string, nextPageToken?: string) => ({
      places: Array.from({ length: 20 }, (_, index) => place(`${prefix}-${index}`)),
      nextPageToken,
    });
    type Body = { pageToken?: string; includedType?: string; textQuery: string; locationRestriction: { rectangle: { low: { latitude: number; longitude: number } } } };

    function mockApi(respond: (body: Body, call: number) => unknown) {
      let call = 0;
      global.fetch = jest.fn().mockImplementation(async (_url: string, options: { body: string }) => {
        call += 1;
        const json = respond(JSON.parse(options.body), call);
        return json === null
          ? { ok: false, status: 500, json: async () => ({}), text: async () => 'erro' }
          : { ok: true, status: 200, json: async () => json, text: async () => '' };
      }) as unknown as typeof fetch;
    }

    const threePages = (body: Body) => {
      const token = body.pageToken ?? 'p1';
      const next = token === 'p1' ? 'p2' : token === 'p2' ? 'p3' : undefined;
      const { low } = body.locationRestriction.rectangle;
      return page(`${low.latitude.toFixed(2)}/${low.longitude.toFixed(2)}-${token}`, next);
    };

    it('AC-12: segue as páginas até acabar; área não cheia', async () => {
      mockApi((body) => (body.pageToken === 't2' ? { places: [place('ultimo')] } : page('a', 't2')));

      const result = await new GooglePlacesService('k').searchArea(input, onGoogleCall());

      expect(result.items).toHaveLength(21);
      expect(result.isFull).toBe(false);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('specs/0395 AC-3: área cheia faz só 3 chamadas e avisa isFull (não busca os quadrantes sozinha)', async () => {
      mockApi(threePages);
      const counter = onGoogleCall();

      const result = await new GooglePlacesService('k').searchArea(input, counter);

      expect(global.fetch).toHaveBeenCalledTimes(3);
      expect(counter).toHaveBeenCalledTimes(3);
      expect(result).toMatchObject({ isFull: true });
      expect(result.items).toHaveLength(60);
    });

    it('specs/0395 REQ-2: quadrantes sob pedido — 12 chamadas, sem repetir estabelecimento, cada uma contada', async () => {
      mockApi(threePages);
      const counter = onGoogleCall();

      const items = await new GooglePlacesService('k').searchQuadrants(input, counter);

      expect(global.fetch).toHaveBeenCalledTimes(12);
      expect(counter).toHaveBeenCalledTimes(12);
      expect(items).toHaveLength(240);
      expect(new Set(items.map((item) => item.placeId)).size).toBe(240);
    });

    it('AC-12: quadrante que falha não derruba os outros', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      mockApi((body, call) => (call === 1 ? null : { places: [place(`q${call}`)] }));

      await expect(new GooglePlacesService('k').searchQuadrants(input, onGoogleCall())).resolves.toHaveLength(3);
      errorSpy.mockRestore();
    });

    it('chamada com erro não é contada', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      mockApi(() => null);
      const counter = onGoogleCall();

      await expect(new GooglePlacesService('k').searchQuadrants(input, counter)).rejects.toThrow('500');
      expect(counter).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('AC-12: fora do raio (canto do retângulo) não aparece', async () => {
      mockApi(() => ({ places: [place('dentro'), place('canto', -5.8 + 0.085, -35.2 + 0.085)] }));

      const result = await new GooglePlacesService('k').searchArea(input, onGoogleCall());

      expect(result.items.map((item) => item.placeId)).toEqual(['dentro']);
    });

    it('AC-10: ramo sem tipo na Google busca só pelo nome', async () => {
      mockApi(() => ({ places: [] }));

      await new GooglePlacesService('k').searchArea({ ...input, query: 'Pastelaria', placesType: undefined }, onGoogleCall());

      const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body) as Body;
      expect(body.textQuery).toBe('Pastelaria');
      expect(body).not.toHaveProperty('includedType');
    });
  });
});
