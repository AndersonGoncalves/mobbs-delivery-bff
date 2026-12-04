import type { Request, Response, Server } from 'restify';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { UploadsController } from './uploads.controller';

jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));
jest.mock('../../../shared/storage/s3-client', () => ({ s3Client: {} }));

type FakeRequest = Partial<Pick<Request, 'body' | 'restaurantId'>>;
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  function register(method: string) {
    return (path: string, ...handlers: RouteHandler[]) => {
      routes[`${method} ${path}`] = handlers;
    };
  }
  const application = { get: register('GET'), put: register('PUT'), patch: register('PATCH'), post: register('POST'), del: register('DEL') };
  return { application: application as unknown as Server, routes };
}

async function runAuthenticatedChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(1)) {
    await handler(req, res);
  }
}

const passthroughOperatorMiddleware = async (req: FakeRequest) => {
  req.restaurantId = 'r-1';
};

describe('UploadsController', () => {
  beforeEach(() => {
    jest.mocked(getSignedUrl).mockResolvedValue('https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/restaurants/r-1/logo.png?X-Amz-Signature=abc');
  });

  function setup() {
    const { application, routes } = buildFakeApplication();
    new UploadsController(passthroughOperatorMiddleware).initializeRoutes(application);
    return { routes };
  }

  it('AC-1: devolve uploadUrl (assinada) e publicUrl (sem query string) a partir de kind+filename', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['POST /restaurants/me/uploads/presign'], { body: { kind: 'logo', filename: 'foto.png' } }, { json });

    expect(json).toHaveBeenCalledWith(200, {
      uploadUrl: 'https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/restaurants/r-1/logo.png?X-Amz-Signature=abc',
      publicUrl: 'https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/restaurants/r-1/logo.png',
    });
  });

  it('usa o restaurantId da sessão (nunca do corpo)', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/me/uploads/presign'],
      { body: { kind: 'logo', filename: 'foto.png', restaurantId: 'outro-restaurante' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ publicUrl: expect.stringContaining('restaurants/r-1/') }));
  });

  // specs/0133-foto-materia-prima
  it('AC-1: aceita kind "rawMaterial"', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['POST /restaurants/me/uploads/presign'], { body: { kind: 'rawMaterial', filename: 'foto.png' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ publicUrl: expect.stringContaining('restaurants/r-1/raw-materials/') }));
  });

  it('aceita kind "operatorPhoto"', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/me/uploads/presign'],
      { body: { kind: 'operatorPhoto', filename: 'perfil.png' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      publicUrl: expect.stringContaining('restaurants/r-1/operators/'),
    }));
  });

  // Pedido explícito do usuário (follow-up) — automação de postagens no Instagram.
  it('aceita kind "instagramPost"', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /restaurants/me/uploads/presign'],
      { body: { kind: 'instagramPost', filename: 'foto.png' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      publicUrl: expect.stringContaining('restaurants/r-1/instagram-posts/'),
    }));
  });

  it('rejeita com 400 quando kind não é um dos valores aceitos', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(routes['POST /restaurants/me/uploads/presign'], { body: { kind: 'invalido', filename: 'foto.png' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejeita com 400 quando filename está vazio', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(routes['POST /restaurants/me/uploads/presign'], { body: { kind: 'logo', filename: '' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('specs/0249 S04: foto de produto também devolve a URL assinada da miniatura (thumbs/ com o mesmo nome)', async () => {
    jest.mocked(getSignedUrl).mockReset().mockImplementation(async (_client, command) => `signed:${(command as { input: { Key: string } }).input.Key}`);
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['POST /restaurants/me/uploads/presign'], { body: { kind: 'product', filename: 'foto.jpg' } }, { json });

    const body = json.mock.calls[0][1] as { uploadUrl: string; publicUrl: string; thumbnailUploadUrl: string };
    expect(body.uploadUrl).toMatch(/^signed:restaurants\/r-1\/products\/[^/]+\.jpg$/);
    const key = body.uploadUrl.slice('signed:'.length);
    expect(body.thumbnailUploadUrl).toBe(`signed:${key.replace('/products/', '/products/thumbs/')}`);
  });

  it('specs/0249 S04: logo não ganha miniatura', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['POST /restaurants/me/uploads/presign'], { body: { kind: 'logo', filename: 'foto.png' } }, { json });

    expect(json.mock.calls[0][1]).not.toHaveProperty('thumbnailUploadUrl');
  });
});
