import { SupportAccessController } from './support-access.controller';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';

type Handler = (req: unknown, res: unknown) => Promise<void>;

function setup(extra: IRestaurant[] = []) {
  const routes: Record<string, Handler[]> = {};
  const application = { get: (path: string, ...handlers: Handler[]) => { routes[`GET ${path}`] = handlers; } };
  const restaurants = [
    { id: 'r-2', name: 'Sabor Único', slug: 'sabor-unico', isActive: true },
    { id: 'r-1', name: 'Marmitaria Caseira', slug: 'marmitaria-caseira', isActive: true, logoUrl: 'logo.png' },
    ...extra,
  ] as IRestaurant[];
  new SupportAccessController({ listAll: async () => restaurants }, ['suporte@bsdelivery.com.br']).initializeRoutes(application as never);
  // Pula o Firebase (spec própria) e roda o resto.
  const run = async (route: string, req: unknown) => {
    const json = jest.fn();
    const header = jest.fn();
    for (const handler of routes[route].slice(1)) await handler(req, { json, header });
    return Object.assign(json, { header });
  };
  return { run };
}

describe('specs/0254 — SupportAccessController', () => {
  it('AC-3: suporte vê todos os restaurantes em ordem de nome, com busca sem acento', async () => {
    const { run } = setup();
    const all = await run('GET /support-access/restaurants', { user: { email: 'SUPORTE@bsdelivery.com.br', signInProvider: 'google.com' }, query: {} });
    expect(all.mock.calls[0][1].map((r: { name: string }) => r.name)).toEqual(['Marmitaria Caseira', 'Sabor Único']);

    const filtered = await run('GET /support-access/restaurants', { user: { email: 'suporte@bsdelivery.com.br', signInProvider: 'google.com' }, query: { search: 'unico' } });
    expect(filtered.mock.calls[0][1]).toEqual([{ id: 'r-2', name: 'Sabor Único', slug: 'sabor-unico', logoUrl: null, isActive: true }]);
  });

  it('AC-3: e-mail comum recebe 403 na lista e isSupport false', async () => {
    const { run } = setup();
    await expect(run('GET /support-access/restaurants', { user: { email: 'dono@loja.com' }, query: {} })).rejects.toMatchObject({ statusCode: 403 });

    const me = await run('GET /support-access/me', { user: { email: 'dono@loja.com' } });
    expect(me).toHaveBeenCalledWith(200, { isSupport: false });
    const support = await run('GET /support-access/me', { user: { email: 'suporte@bsdelivery.com.br', signInProvider: 'google.com' } });
    expect(support).toHaveBeenCalledWith(200, { isSupport: true, kind: 'platform' });
  });

  it('specs/0361 AC-2: suporte com senha (mesmo confirmada) não é suporte na pergunta e recebe GOOGLE_LOGIN_REQUIRED na lista', async () => {
    const { run } = setup();
    const user = { uid: 'u', email: 'suporte@bsdelivery.com.br', emailVerified: true, signInProvider: 'password' };

    const me = await run('GET /support-access/me', { user });
    expect(me).toHaveBeenCalledWith(200, { isSupport: false });
    await expect(run('GET /support-access/restaurants', { user, query: {} })).rejects.toMatchObject({ statusCode: 403, name: 'GoogleLoginRequiredError' });
  });

  it('AC-8: devolve no máximo 50 e o total real em X-Total-Count', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `x-${i}`, name: `Loja ${String(i).padStart(2, '0')}`, slug: `loja-${i}`, isActive: true }));
    const { run } = setup(many as IRestaurant[]);
    const result = await run('GET /support-access/restaurants', { user: { email: 'suporte@bsdelivery.com.br', signInProvider: 'google.com' }, query: {} });

    expect(result.mock.calls[0][1]).toHaveLength(50);
    expect(result.header).toHaveBeenCalledWith('X-Total-Count', '62');
  });
});
