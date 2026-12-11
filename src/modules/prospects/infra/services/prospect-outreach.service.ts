import { randomUUID } from 'crypto';

import { IPlatformWhatsAppConnectionService } from '../../../whatsapp-connection/domain/services/i-platform-whatsapp-connection.service';
import { buildProspectOutreachMessage } from '../../domain/build-prospect-outreach-message';
import { isNotOnWhatsAppError } from '../../domain/is-not-on-whatsapp-error';
import { IProspectRepository } from '../../domain/repositories/prospect.repository.interface';
import { IProspectOutreachService, ProspectBatch, ProspectBatchRefusedError } from '../../domain/services/i-prospect-outreach.service';

export interface ProspectOutreachOptions {
  /** specs/0247 REQ-6 — intervalo sorteado entre uma mensagem e outra. */
  minIntervalMs: number;
  maxIntervalMs: number;
  /** REQ-7 — a sessão cai e volta sozinha em segundos; só para o lote se não voltar neste prazo. */
  reconnectGraceMs: number;
  /** Envio sem resposta não pode prender o lote para sempre. */
  sendTimeoutMs: number;
}

const DEFAULT_OPTIONS: ProspectOutreachOptions = {
  minIntervalMs: 20_000,
  maxIntervalMs: 40_000,
  reconnectGraceMs: 30_000,
  sendTimeoutMs: 90_000,
};

/** REQ-7 */
const MAX_CONSECUTIVE_FAILURES = 5;
const RECONNECT_POLL_MS = 1000;

/**
 * specs/0124-campanha-whatsapp-prospects / specs/0247-prospeccao-filtros-e-envio-em-lote — envia a
 * mensagem de abordagem pela sessão de WhatsApp da plataforma: em lote, em segundo plano (um lote
 * por vez), ou pra um número avulso (0124 REQ-11).
 */
export class ProspectOutreachService implements IProspectOutreachService {
  private batch: ProspectBatch | null = null;
  private stopRequested = false;
  private wakeUp: (() => void) | null = null;
  private readonly options: ProspectOutreachOptions;

  constructor(
    private readonly prospectRepository: IProspectRepository,
    private readonly platformWhatsAppConnectionService: IPlatformWhatsAppConnectionService,
    options: Partial<ProspectOutreachOptions> = {},
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  async startBatch(prospectIds: string[], message: string, imageUrl?: string): Promise<ProspectBatch> {
    if (!(await this.platformWhatsAppConnectionService.getConnectionStatus())) {
      throw new ProspectBatchRefusedError('WhatsApp da plataforma não conectado');
    }
    // Sem `await` entre a checagem e a atribuição: dois pedidos simultâneos não passam juntos.
    if (this.batch?.status === 'running') {
      throw new ProspectBatchRefusedError('Já existe um envio em andamento. Aguarde terminar ou pare o envio.');
    }

    const uniqueIds = [...new Set(prospectIds)];
    const batch: ProspectBatch = {
      id: randomUUID(),
      status: 'running',
      total: uniqueIds.length,
      sent: 0,
      failures: [],
      startedAt: new Date().toISOString(),
    };
    this.batch = batch;
    this.stopRequested = false;

    void this.runBatch(batch, uniqueIds, message, imageUrl).catch((error) => {
      console.error('[prospects] lote interrompido por erro inesperado:', error);
      this.finish(batch, 'stopped', 'Erro inesperado no servidor.');
    });
    return this.snapshot(batch);
  }

  getBatch(): ProspectBatch | null {
    return this.batch ? this.snapshot(this.batch) : null;
  }

  stopBatch(): ProspectBatch | null {
    if (this.batch?.status === 'running') {
      this.stopRequested = true;
      this.wakeUp?.();
    }
    return this.getBatch();
  }

  async contactAdHoc(phone: string, message: string, imageUrl?: string): Promise<void> {
    // 0124 REQ-11, nota da spec — sem nome associado, {nomeContato} vira string vazia.
    await this.send(phone, buildProspectOutreachMessage(message, ''), imageUrl);
  }

  private async runBatch(batch: ProspectBatch, prospectIds: string[], message: string, imageUrl?: string): Promise<void> {
    let consecutiveFailures = 0;

    for (let index = 0; index < prospectIds.length; index++) {
      if (index > 0) await this.wait(this.nextInterval());
      const connected = this.stopRequested || (await this.waitForConnection());
      if (this.stopRequested) return this.finish(batch, 'stopped', 'Envio parado por você.');
      if (!connected) return this.finish(batch, 'stopped', 'O WhatsApp da plataforma desconectou.');

      const success = await this.contactOne(batch, prospectIds[index], message, imageUrl);
      consecutiveFailures = success ? 0 : consecutiveFailures + 1;
      const isLast = index === prospectIds.length - 1;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES && !isLast) {
        return this.finish(batch, 'stopped', `${MAX_CONSECUTIVE_FAILURES} falhas seguidas.`);
      }
    }

    this.finish(batch, 'completed');
  }

  private async contactOne(batch: ProspectBatch, prospectId: string, message: string, imageUrl?: string): Promise<boolean> {
    let establishmentName = 'Contato não encontrado';
    let phone: string | undefined;
    try {
      const prospect = await this.prospectRepository.findById(prospectId);
      if (!prospect) throw new Error('Prospect não encontrado');
      establishmentName = prospect.establishmentName;
      phone = prospect.phone;
      // 0124 REQ-5 — defesa também no backend; a tela já desabilita a seleção pra quem não tem telefone.
      if (!phone) throw new Error('Prospect sem telefone válido');

      const contactLabel = prospect.contactName ?? prospect.establishmentName;
      await this.withTimeout(this.send(phone, buildProspectOutreachMessage(message, contactLabel), imageUrl));
    } catch (error) {
      // 0124 REQ-8 — falha individual nunca propaga: não pode travar o envio dos demais.
      console.error(`[prospects] falha ao enviar mensagem de abordagem pro prospect ${prospectId}:`, error);
      const errorMessage = error instanceof Error ? error.message : 'Falha ao enviar';
      batch.failures.push({ prospectId, establishmentName, phone, error: errorMessage });
      await this.recordFailure(prospectId, errorMessage);
      return false;
    }

    batch.sent += 1;
    try {
      await this.prospectRepository.markContacted(prospectId, new Date().toISOString());
    } catch (error) {
      // A mensagem já saiu: não pode virar "falha", senão seria reenviada.
      console.error(`[prospects] mensagem enviada, mas não marcada no prospect ${prospectId}:`, error);
    }
    return true;
  }

  /** specs/0278-prospeccao-filtro-erros REQ-1 — a falha fica no prospect (antes só existia no resumo do lote), pra
   * tela tirá-lo de "Não enviados". Erro aqui só é logado: nunca interrompe o lote. */
  private async recordFailure(prospectId: string, errorMessage: string): Promise<void> {
    try {
      await this.prospectRepository.markContactFailed(prospectId, new Date().toISOString(), errorMessage, isNotOnWhatsAppError(errorMessage));
    } catch (error) {
      console.error(`[prospects] falha no envio não registrada no prospect ${prospectId}:`, error);
    }
  }

  private async send(phone: string, text: string, imageUrl?: string): Promise<void> {
    if (imageUrl) {
      await this.platformWhatsAppConnectionService.sendImageMessage(phone, imageUrl, text);
    } else {
      await this.platformWhatsAppConnectionService.sendMessage(phone, text);
    }
  }

  private async waitForConnection(): Promise<boolean> {
    const deadline = Date.now() + this.options.reconnectGraceMs;
    while (!(await this.platformWhatsAppConnectionService.getConnectionStatus())) {
      if (this.stopRequested || Date.now() >= deadline) return false;
      await this.wait(Math.min(RECONNECT_POLL_MS, this.options.reconnectGraceMs));
    }
    return true;
  }

  private async withTimeout(sending: Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('O WhatsApp não respondeu; a mensagem pode ter sido enviada. Confira antes de reenviar.')),
        this.options.sendTimeoutMs,
      );
    });
    try {
      await Promise.race([sending, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private nextInterval(): number {
    const { minIntervalMs, maxIntervalMs } = this.options;
    return minIntervalMs + Math.round(Math.random() * (maxIntervalMs - minIntervalMs));
  }

  /** Espera que o "Parar envio" interrompe na hora. */
  private wait(ms: number): Promise<void> {
    if (ms <= 0 || this.stopRequested) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wakeUp = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wakeUp = done;
    });
  }

  private finish(batch: ProspectBatch, status: 'completed' | 'stopped', stopReason?: string): void {
    batch.status = status;
    batch.stopReason = stopReason;
    batch.finishedAt = new Date().toISOString();
    console.log(`[prospects] lote ${status}: ${batch.sent}/${batch.total} enviados, ${batch.failures.length} com erro ${stopReason ?? ''}`);
  }

  private snapshot(batch: ProspectBatch): ProspectBatch {
    return { ...batch, failures: [...batch.failures] };
  }
}
