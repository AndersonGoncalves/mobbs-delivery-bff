import pino from 'pino';

import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IWhatsAppConnectionService } from '../domain/services/i-whatsapp-connection.service';
import { toWhatsAppJidCandidates } from '../domain/whatsapp-jid';
import { getBaileysVersion, loadBaileys } from './load-baileys';
import { clearWhatsAppSession, useMongoAuthState } from './mongo-auth-state';
import { saveCredsSafely } from './save-creds-safely';

type BaileysModule = typeof import('@whiskeysockets/baileys');
type WASocket = ReturnType<BaileysModule['makeWASocket']>;

interface SessionEntry {
  socket: WASocket;
  qr: string | null;
  connected: boolean;
  /** `true` depois do primeiro `open` — distingue queda de uma sessão viva de um QR abandonado. */
  everConnected: boolean;
}

const logger = pino({ level: 'silent' });

// Achado de auditoria (2026-10-31, crítico) — reconectar imediatamente, sem nenhum atraso, podia
// virar um loop rápido e sem fim em degradação de rede, sobrecarregando o processo e batendo
// repetidamente nos servidores do WhatsApp (risco real de banimento do número). Backoff
// exponencial com teto: 2s, 4s, 8s... até no máximo 2 minutos entre tentativas; o contador zera
// assim que a conexão abre de verdade.
const RECONNECT_BASE_DELAY_MS = 2_000;
const RECONNECT_MAX_DELAY_MS = 120_000;

/**
 * specs/0013-notificacoes-whatsapp — implementação real via Baileys (decisão do usuário,
 * 2026-09-09). Uma instância de socket por restaurante, mantida em memória
 * (`Map<restaurantId, SessionEntry>`) enquanto o processo do BFF estiver de pé; credenciais
 * persistidas em MongoDB (`useMongoAuthState`) pra sobreviver a reinícios/deploys sem exigir
 * reconectar toda vez.
 *
 * **Não testável de ponta a ponta neste ambiente** (não há um número/aparelho real pra escanear
 * o QR) — implementado contra a API documentada do Baileys; ver `specs/0013-notificacoes-
 * whatsapp/plan.md`, "Riscos e alternativas consideradas".
 */
export class WhatsAppConnectionService implements IWhatsAppConnectionService {
  private readonly sessions = new Map<string, SessionEntry>();
  // Achado de auditoria (2026-10-31) — tentativas de reconexão CONSECUTIVAS por restaurante,
  // vive fora de `SessionEntry` (que é recriada a cada `connect()`) pra sobreviver entre elas;
  // zerada assim que a conexão abre de verdade (`connection.update` com `connection === 'open'`).
  private readonly reconnectAttempts = new Map<string, number>();

  constructor(private readonly restaurantRepository: IRestaurantRepository) {}

  async startPairing(restaurantId: string): Promise<string | null> {
    const existing = this.sessions.get(restaurantId);
    if (existing?.connected) return null;
    if (existing?.qr) return existing.qr;

    await this.connect(restaurantId);
    return this.waitForQr(restaurantId);
  }

  async getConnectionStatus(restaurantId: string): Promise<boolean> {
    return this.sessions.get(restaurantId)?.connected ?? false;
  }

  async disconnect(restaurantId: string): Promise<void> {
    const entry = this.sessions.get(restaurantId);
    if (entry) {
      await entry.socket.logout().catch(() => undefined);
      this.sessions.delete(restaurantId);
    }
    this.reconnectAttempts.delete(restaurantId);
    await clearWhatsAppSession(restaurantId);
    await this.restaurantRepository.setWhatsappConnected(restaurantId, false);
  }

  async sendMessage(restaurantId: string, phone: string, text: string): Promise<void> {
    const entry = this.sessions.get(restaurantId);
    if (!entry?.connected) {
      throw new Error(`WhatsApp não conectado para o restaurante ${restaurantId}`);
    }
    const jid = await this.resolveRecipientJid(entry.socket, phone);
    await entry.socket.sendMessage(jid, { text });
    console.log(`[whatsapp] mensagem enviada pelo restaurante ${restaurantId} para ${jid}`);
  }

  /** specs/0092-campanha-whatsapp-clientes — mesma resolução de JID de `sendMessage`, payload de
   * mídia do Baileys (`{ image: { url }, caption }`) em vez de `{ text }`. */
  async sendImageMessage(restaurantId: string, phone: string, imageUrl: string, caption: string): Promise<void> {
    const entry = this.sessions.get(restaurantId);
    if (!entry?.connected) {
      throw new Error(`WhatsApp não conectado para o restaurante ${restaurantId}`);
    }
    const jid = await this.resolveRecipientJid(entry.socket, phone);
    await entry.socket.sendMessage(jid, { image: { url: imageUrl }, caption });
    console.log(`[whatsapp] imagem enviada pelo restaurante ${restaurantId} para ${jid}`);
  }

  /** specs/0068 — o `sendMessage` do Baileys não falha pra um número que não existe no WhatsApp
   * (some sem entrega e sem erro). Pergunta ao WhatsApp qual JID candidato (com/sem o nono dígito)
   * é real; se a consulta em si falhar, cai no JID padrão em vez de travar o envio. */
  private async resolveRecipientJid(socket: WASocket, phone: string): Promise<string> {
    const candidates = toWhatsAppJidCandidates(phone);
    let results: Array<{ jid: string; exists: boolean }> | undefined;
    try {
      results = await socket.onWhatsApp(...candidates);
    } catch (error) {
      console.warn('[whatsapp] onWhatsApp falhou; usando o JID padrão:', error);
      return candidates[0];
    }
    const found = results?.find((result) => result.exists);
    if (!found) {
      throw new Error(`O número ${candidates[0].split('@')[0]} não está registrado no WhatsApp`);
    }
    return found.jid;
  }

  async restoreConnectedSessions(): Promise<void> {
    const restaurantIds = await this.restaurantRepository.findWhatsappConnectedIds();
    for (const restaurantId of restaurantIds) {
      try {
        await this.connect(restaurantId);
        console.log(`[whatsapp] sessão do restaurante ${restaurantId} reaberta no boot`);
      } catch (error) {
        console.error(`[whatsapp] falha ao reabrir a sessão do restaurante ${restaurantId}:`, error);
      }
    }
  }

  /** Espera o primeiro QR (evento assíncrono do Baileys) chegar, com um teto de tempo — não tem
   * como devolver o QR de forma síncrona. */
  private async waitForQr(restaurantId: string, timeoutMs = 15_000): Promise<string | null> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const entry = this.sessions.get(restaurantId);
      if (entry?.qr) return entry.qr;
      if (entry?.connected) return null;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return null;
  }

  private async connect(restaurantId: string): Promise<void> {
    const { makeWASocket, makeCacheableSignalKeyStore, DisconnectReason } = await loadBaileys();
    const { state, saveCreds } = await useMongoAuthState(restaurantId);
    const version = await getBaileysVersion();

    const socket = makeWASocket({
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
      logger,
      version,
    });

    const entry: SessionEntry = { socket, qr: null, connected: false, everConnected: false };
    this.sessions.set(restaurantId, entry);

    // specs/0013 T022 — falha ao gravar no Mongo vira log, não derruba a API.
    socket.ev.on('creds.update', saveCredsSafely(saveCreds, `restaurante ${restaurantId}`));

    // Achado crítico da auditoria pós-merge (31/10/2026) — "listener do WhatsApp com await fora
    // de try/catch": o handler global de exceção (main.ts, mesclado hoje) contém uma rejeição
    // não tratada aqui, mas só como último recurso — sem try/catch próprio, uma falha num
    // `await` qualquer (ex. Mongo indisponível bem na hora do `setWhatsappConnected`) ainda
    // deixava a sessão deste restaurante num estado indefinido, sem log nenhum do que
    // aconteceu. Todo o corpo do listener agora está protegido; uma falha aqui nunca mais
    // depende só da rede de segurança do processo pra não se perder em silêncio.
    socket.ev.on('connection.update', async (update) => {
      try {
        if (update.qr) {
          entry.qr = update.qr;
        }

        if (update.connection === 'open') {
          entry.connected = true;
          entry.everConnected = true;
          entry.qr = null;
          this.reconnectAttempts.delete(restaurantId);
          await this.restaurantRepository.setWhatsappConnected(restaurantId, true);
        }

        if (update.connection === 'close') {
          entry.connected = false;
          // `disconnect()` já tirou a entrada do mapa antes do `logout()` — nesse caso não há o que
          // reconectar. Só remove a própria entrada: um reconector pode ter posto um socket novo.
          const wasCurrent = this.sessions.get(restaurantId) === entry;
          if (wasCurrent) this.sessions.delete(restaurantId);

          const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output
            ?.statusCode;
          if (statusCode === DisconnectReason.loggedOut) {
            await this.restaurantRepository.setWhatsappConnected(restaurantId, false);
            await clearWhatsAppSession(restaurantId);
            return;
          }
          if (!wasCurrent) return;

          // specs/0067 — depois de ler o QR o WhatsApp encerra o socket com `restartRequired` (515) e
          // exige abrir um novo com as credenciais recém-salvas; sem isto o pareamento nunca
          // completava. Uma queda de sessão que já esteve conectada também reconecta (rede/timeout);
          // um QR que expirou sem ninguém ler NÃO reconecta (o operador clica de novo).
          if (statusCode !== DisconnectReason.restartRequired && !entry.everConnected) {
            await this.restaurantRepository.setWhatsappConnected(restaurantId, false);
            return;
          }
          const attempt = (this.reconnectAttempts.get(restaurantId) ?? 0) + 1;
          this.reconnectAttempts.set(restaurantId, attempt);
          const delayMs = Math.min(RECONNECT_BASE_DELAY_MS * 2 ** (attempt - 1), RECONNECT_MAX_DELAY_MS);
          console.log(
            `[whatsapp] conexão do restaurante ${restaurantId} fechou (código ${statusCode}); reconectando em ${delayMs}ms (tentativa ${attempt})`,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          try {
            await this.connect(restaurantId);
          } catch (error) {
            await this.restaurantRepository.setWhatsappConnected(restaurantId, false);
            console.error(`[whatsapp] falha ao reconectar o restaurante ${restaurantId}:`, error);
          }
        }
      } catch (error) {
        console.error(`[whatsapp] falha não tratada no connection.update do restaurante ${restaurantId}:`, error);
      }
    });
  }
}
