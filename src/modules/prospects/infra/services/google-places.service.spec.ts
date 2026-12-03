import { GooglePlacesService } from './google-places.service';

function mockFetchOnce(response: { ok: boolean; status?: number; json?: unknown; text?: string }) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status ?? (response.ok ? 200 : 500),
    json: async () => response.json,
    text: async () => response.text ?? '',
  }) as unknown as typeof fetch;
}

describe('GooglePlacesService (specs/0123-prospeccao-restaurantes-google-maps)', () => {
  it('REQ-8: sem API key configurada, lança erro claro sem tentar chamar a API', async () => {
    const service = new GooglePlacesService(undefined);
    global.fetch = jest.fn();

    await expect(
      service.searchNearby({ latitude: -3.73, longitude: -38.52, radiusMeters: 5000, query: 'Pizzaria', placesType: 'pizza_restaurant' }),
    ).rejects.toThrow('GOOGLE_PLACES_API_KEY');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('REQ-5: monta o corpo da requisição certo (texto, tipo, área) e mapeia a resposta', async () => {
    mockFetchOnce({
      ok: true,
      json: {
        places: [
          {
            id: 'place-1',
            displayName: { text: 'Pizzaria do João' },
            formattedAddress: 'Rua A, 123',
            nationalPhoneNumber: '(85) 98640-4604',
            rating: 4.5,
            location: { latitude: -3.73, longitude: -38.52 },
          },
        ],
      },
    });
    const service = new GooglePlacesService('fake-key');

    const results = await service.searchNearby({ latitude: -3.73, longitude: -38.52, radiusMeters: 5000, query: 'Pizzaria', placesType: 'pizza_restaurant' });

    expect(results).toEqual([
      {
        placeId: 'place-1',
        name: 'Pizzaria do João',
        address: 'Rua A, 123',
        phone: '(85) 98640-4604',
        rating: 4.5,
        latitude: -3.73,
        longitude: -38.52,
      },
    ]);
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

  it('REQ-5: resposta sem "places" (nenhum resultado) vira lista vazia, não erro', async () => {
    mockFetchOnce({ ok: true, json: {} });
    const service = new GooglePlacesService('fake-key');

    const results = await service.searchNearby({ latitude: -3.73, longitude: -38.52, radiusMeters: 5000, query: 'Pizzaria', placesType: 'pizza_restaurant' });

    expect(results).toEqual([]);
  });

  it('REQ-8: resposta de erro HTTP da Google lança com o status', async () => {
    mockFetchOnce({ ok: false, status: 403, text: 'PERMISSION_DENIED' });
    const service = new GooglePlacesService('fake-key');

    await expect(
      service.searchNearby({ latitude: -3.73, longitude: -38.52, radiusMeters: 5000, query: 'Pizzaria', placesType: 'pizza_restaurant' }),
    ).rejects.toThrow('403');
  });

  describe('specs/0247', () => {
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

    it('AC-12: segue as páginas até acabar, sem dividir a área quando não encheu', async () => {
      mockApi((body) => (body.pageToken === 't2' ? { places: [place('ultimo')] } : page('a', 't2')));

      const results = await new GooglePlacesService('k').searchNearby(input);

      expect(results).toHaveLength(21);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('AC-12: área cheia repete nos 4 quadrantes, sem repetir estabelecimento, em até 15 chamadas', async () => {
      mockApi((body, call) => {
        const token = body.pageToken ?? 'p1';
        const next = token === 'p1' ? 'p2' : token === 'p2' ? 'p3' : undefined;
        if (call <= 3) return page(`geral-${token}`, next);
        const { low } = body.locationRestriction.rectangle;
        return page(`${low.latitude.toFixed(2)}/${low.longitude.toFixed(2)}-${token}`, next);
      });

      const results = await new GooglePlacesService('k').searchNearby(input);

      expect(global.fetch).toHaveBeenCalledTimes(15);
      expect(results).toHaveLength(300);
      expect(new Set(results.map((item) => item.placeId)).size).toBe(300);
    });

    it('AC-12: quadrante que falha não derruba a busca', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      mockApi((body, call) => {
        if (call > 3) return null;
        return page(`g${call}`, call < 3 ? `t${call}` : undefined);
      });

      await expect(new GooglePlacesService('k').searchNearby(input)).resolves.toHaveLength(60);
      errorSpy.mockRestore();
    });

    it('AC-12: fora do raio (canto do retângulo) não aparece', async () => {
      mockApi(() => ({ places: [place('dentro'), place('canto', -5.8 + 0.085, -35.2 + 0.085)] }));

      const results = await new GooglePlacesService('k').searchNearby(input);

      expect(results.map((item) => item.placeId)).toEqual(['dentro']);
    });

    it('AC-10: ramo sem tipo na Google busca só pelo nome', async () => {
      mockApi(() => ({ places: [] }));

      await new GooglePlacesService('k').searchNearby({ ...input, query: 'Pastelaria', placesType: undefined });

      const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body) as Body;
      expect(body.textQuery).toBe('Pastelaria');
      expect(body).not.toHaveProperty('includedType');
    });
  });
});
