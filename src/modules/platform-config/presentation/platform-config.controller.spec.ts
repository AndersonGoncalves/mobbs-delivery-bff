import type { Request, Response, Server } from 'restify';
import type { IPlatformConfigRepository, PlatformConfigSnapshot } from '../domain/platform-config.repository.interface';
import { PlatformConfigController } from './platform-config.controller';

type Handler = (req: Request, res: Response) => Promise<void>;

function buildSnapshot(overrides: Partial<PlatformConfigSnapshot> = {}): PlatformConfigSnapshot {
  return {
    asaasIntegrationEnabled: false,
    mercadoPagoIntegrationEnabled: false,
    ifoodIntegrationEnabled: false,
    ninetyNineFoodIntegrationEnabled: false,
    keetaIntegrationEnabled: false,
    lalamoveIntegrationEnabled: false,
    rappiIntegrationEnabled: false,
    kdsAppEnabled: false,
    comandaAppEnabled: false,
    totemAppEnabled: false,
    instagramAutomationEnabled: false,
    ...overrides,
  };
}

function setup(snapshot: PlatformConfigSnapshot = buildSnapshot()) {
  const platformConfigRepository: IPlatformConfigRepository = {
    isAsaasIntegrationEnabled: jest.fn(),
    isMercadoPagoIntegrationEnabled: jest.fn(),
    isIfoodIntegrationEnabled: jest.fn(),
    isNinetyNineFoodIntegrationEnabled: jest.fn(),
    isKeetaIntegrationEnabled: jest.fn(),
    isLalamoveIntegrationEnabled: jest.fn().mockResolvedValue(false),
    isRappiIntegrationEnabled: jest.fn().mockResolvedValue(false),
    isKdsAppEnabled: jest.fn(),
    isComandaAppEnabled: jest.fn(),
    isTotemAppEnabled: jest.fn(),
    isInstagramAutomationEnabled: jest.fn(),
    getSnapshot: jest.fn().mockResolvedValue(snapshot),
  };
  const routes: Record<string, Handler[]> = {};
  const register = (method: string) => (path: string, ...handlers: Handler[]) => { routes[`${method} ${path}`] = handlers; };
  new PlatformConfigController(platformConfigRepository).initializeRoutes({ get: register('GET') } as unknown as Server);
  async function run(route: string) {
    const json = jest.fn();
    for (const handler of routes[route]) await handler({} as Request, { json } as unknown as Response);
    return { json };
  }
  return { platformConfigRepository, run };
}

describe('PlatformConfigController (specs/0209-desacoplar-integracoes-cnpj-plataforma)', () => {
  // ADR-3 — endpoint público, sem auth (não há middleware antes do handler na rota registrada).
  it('AC-6: GET /platform/config é público e devolve tudo desligado por padrão', async () => {
    const { json } = await setup().run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, {
      asaasIntegrationEnabled: false,
      asaasIntegrationIsNew: false,
      mercadoPagoIntegrationEnabled: false,
      ifoodIntegrationEnabled: false,
      ifoodIntegrationIsNew: false,
      ninetyNineFoodIntegrationEnabled: false,
      ninetyNineFoodIntegrationIsNew: false,
      keetaIntegrationEnabled: false,
      keetaIntegrationIsNew: false,
      lalamoveIntegrationEnabled: false,
      lalamoveIntegrationIsNew: false,
      rappiIntegrationEnabled: false,
      rappiIntegrationIsNew: false,
      kdsAppEnabled: false,
      kdsAppIsNew: false,
      comandaAppEnabled: false,
      comandaAppIsNew: false,
      totemAppEnabled: false,
      totemAppIsNew: false,
      instagramAutomationEnabled: false,
      instagramAutomationIsNew: false,
    });
  });

  it('AC-5: GET /platform/config devolve asaasIntegrationEnabled: true quando o switch está ligado, independente do Mercado Pago', async () => {
    const { json } = await setup(buildSnapshot({ asaasIntegrationEnabled: true })).run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ asaasIntegrationEnabled: true, mercadoPagoIntegrationEnabled: false }));
  });

  it('devolve mercadoPagoIntegrationEnabled: true quando o switch está ligado, independente do Asaas', async () => {
    const { json } = await setup(buildSnapshot({ mercadoPagoIntegrationEnabled: true })).run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ mercadoPagoIntegrationEnabled: true, asaasIntegrationEnabled: false }));
  });

  it('devolve ifoodIntegrationEnabled/ninetyNineFoodIntegrationEnabled, cada um independente dos outros', async () => {
    const { json } = await setup(buildSnapshot({ ifoodIntegrationEnabled: true })).run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      ifoodIntegrationEnabled: true,
      ninetyNineFoodIntegrationEnabled: false,
      keetaIntegrationEnabled: false,
      asaasIntegrationEnabled: false,
      mercadoPagoIntegrationEnabled: false,
    }));
  });

  // specs/0212-integracao-keeta — mesmo padrão do iFood/99Food acima.
  it('devolve keetaIntegrationEnabled: true quando o switch está ligado, independente dos outros', async () => {
    const { json } = await setup(buildSnapshot({ keetaIntegrationEnabled: true })).run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      keetaIntegrationEnabled: true,
      ifoodIntegrationEnabled: false,
      ninetyNineFoodIntegrationEnabled: false,
    }));
  });

  // specs/0307-integracao-lalamove REQ-12 e specs/0308-integracao-rappi REQ-13 — mesma mecânica do
  // Keeta: cada switch independente, tag "Novo" nos 30 dias depois da ativação.
  it('AC-11 (0307) / AC-11 (0308): Lalamove e Rappi têm switches independentes, com tag "Novo"', async () => {
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    const { json } = await setup(buildSnapshot({
      lalamoveIntegrationEnabled: true,
      lalamoveIntegrationEnabledAt: fiveDaysAgo,
    })).run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      lalamoveIntegrationEnabled: true,
      lalamoveIntegrationIsNew: true,
      rappiIntegrationEnabled: false,
      rappiIntegrationIsNew: false,
      keetaIntegrationEnabled: false,
    }));
  });

  // (ajuste 10/11/2026, pedido explícito do usuário) — os switches de app, cada um
  // independente dos outros (e dos switches de integração). (ajuste 11/11/2026) — Automação Instagram junto.
  it('devolve kdsAppEnabled/comandaAppEnabled/totemAppEnabled/instagramAutomationEnabled, cada um independente dos outros', async () => {
    const { json } = await setup(buildSnapshot({ kdsAppEnabled: true })).run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      asaasIntegrationEnabled: false,
      mercadoPagoIntegrationEnabled: false,
      ifoodIntegrationEnabled: false,
      ninetyNineFoodIntegrationEnabled: false,
      kdsAppEnabled: true,
      comandaAppEnabled: false,
      totemAppEnabled: false,
      instagramAutomationEnabled: false,
    }));
  });

  it('devolve instagramAutomationEnabled: true quando o switch está ligado', async () => {
    const { json } = await setup(buildSnapshot({ instagramAutomationEnabled: true })).run('GET /platform/config');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ instagramAutomationEnabled: true }));
  });

  // (ajuste 11/11/2026, pedido explícito do usuário; janela 10->30 dias em 13/11/2026, também
  // pedido explícito) — tag "Novo" no menu: cada `<switch>IsNew` só é `true` nos primeiros 30
  // dias depois do `<switch>EnabledAt` (carimbado pelo script de ativação) — depois disso, ou se
  // o switch nunca foi ativado, ou se está desligado, some.
  describe('isNew (tag "Novo" no menu)', () => {
    it('isNew é true quando o switch foi ativado há menos de 30 dias', async () => {
      const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
      const { json } = await setup(buildSnapshot({ kdsAppEnabled: true, kdsAppEnabledAt: fiveDaysAgo })).run('GET /platform/config');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ kdsAppIsNew: true }));
    });

    it('isNew é false quando o switch foi ativado há mais de 30 dias', async () => {
      const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      const { json } = await setup(buildSnapshot({ kdsAppEnabled: true, kdsAppEnabledAt: thirtyOneDaysAgo })).run('GET /platform/config');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ kdsAppIsNew: false }));
    });

    it('isNew é false quando o switch nunca foi ativado (sem enabledAt), mesmo que enabled seja true', async () => {
      const { json } = await setup(buildSnapshot({ kdsAppEnabled: true, kdsAppEnabledAt: undefined })).run('GET /platform/config');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ kdsAppIsNew: false }));
    });

    it('isNew é false quando o switch está desligado, mesmo com enabledAt recente (desligou depois de ativar)', async () => {
      const oneDayAgo = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
      const { json } = await setup(buildSnapshot({ kdsAppEnabled: false, kdsAppEnabledAt: oneDayAgo })).run('GET /platform/config');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ kdsAppIsNew: false }));
    });

    it('cada switch calcula isNew de forma independente', async () => {
      const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
      const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      const { json } = await setup(buildSnapshot({
        kdsAppEnabled: true,
        kdsAppEnabledAt: fiveDaysAgo,
        comandaAppEnabled: true,
        comandaAppEnabledAt: thirtyOneDaysAgo,
      })).run('GET /platform/config');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ kdsAppIsNew: true, comandaAppIsNew: false }));
    });

    // specs/0226 AC-A13 — Mercado Pago faz parte do lançamento: nunca "Novo", nem com um carimbo
    // antigo ainda gravado no banco.
    it('AC-A13: Mercado Pago ligado hoje não devolve mercadoPagoIntegrationIsNew', async () => {
      const snapshot = { ...buildSnapshot({ mercadoPagoIntegrationEnabled: true }), mercadoPagoIntegrationEnabledAt: new Date() };
      const { json } = await setup(snapshot).run('GET /platform/config');
      const body = json.mock.calls[0][1];
      expect(body.mercadoPagoIntegrationEnabled).toBe(true);
      expect(body).not.toHaveProperty('mercadoPagoIntegrationIsNew');
    });
  });
});
