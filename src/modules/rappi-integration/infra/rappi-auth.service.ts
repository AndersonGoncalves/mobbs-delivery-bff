import { RappiAuthError, RappiClient } from './rappi-client';

/**
 * specs/0308-integracao-rappi REQ-1 — token M2M da integradora (credencial única da plataforma),
 * guardado em memória. Renova quando falta menos de 10% da validade (ou num `401`, uma tentativa a
 * mais em `withToken`). Um único login em andamento por vez: chamadas concorrentes esperam a mesma
 * promise. Sem refresh token na Rappi — vencido, faz login de novo.
 */
export class RappiAuthService {
  private cached: { token: string; expiresAt: number } | null = null;
  private pending: Promise<string> | null = null;

  constructor(
    private readonly client: RappiClient,
    private readonly clientId: string | undefined,
    private readonly clientSecret: string | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** `false` sem `RAPPI_CLIENT_ID`/`RAPPI_CLIENT_SECRET` (REQ-3: vínculo recusado com mensagem). */
  isConfigured(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  async getAccessToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt > this.now()) return this.cached.token;
    if (!this.pending) {
      this.pending = this.login().finally(() => {
        this.pending = null;
      });
    }
    return this.pending;
  }

  invalidate(): void {
    this.cached = null;
  }

  /** Executa a chamada com o token; num `401`, renova e tenta mais uma vez. */
  async withToken<T>(call: (token: string) => Promise<T>): Promise<T> {
    const token = await this.getAccessToken();
    try {
      return await call(token);
    } catch (error) {
      if (!(error instanceof RappiAuthError)) throw error;
      this.invalidate();
      return call(await this.getAccessToken());
    }
  }

  private async login(): Promise<string> {
    if (!this.isConfigured()) throw new Error('Credencial de integradora Rappi não configurada (RAPPI_CLIENT_ID/RAPPI_CLIENT_SECRET).');
    const { accessToken, expiresIn } = await this.client.login(this.clientId!, this.clientSecret!);
    const safeLifetimeMs = expiresIn * 1000 * 0.9;
    this.cached = { token: accessToken, expiresAt: this.now() + safeLifetimeMs };
    return accessToken;
  }
}
