/**
 * specs/0124-campanha-whatsapp-prospects REQ-2 — sessão de WhatsApp única da PLATAFORMA (não
 * vinculada a nenhum restaurante), usada só pra abordagem comercial de prospects
 * (specs/0123-prospeccao-restaurantes-google-maps). Mesma mecânica do
 * `IWhatsAppConnectionService` (specs/0013), mas sem o parâmetro `restaurantId` — só existe uma
 * sessão de plataforma por vez.
 */
/** specs/0361 REQ-6 — resposta de "este número tem WhatsApp?": `indisponivel` = sessão desconectada, erro ou demora. */
export type WhatsAppNumberCheck = 'sim' | 'nao' | 'indisponivel';

export interface IPlatformWhatsAppConnectionService {
  /** Inicia (ou reaproveita) o pareamento; retorna o texto bruto do QR code pra exibir na
   * retaguarda, ou `null` se já estiver conectado. */
  startPairing(): Promise<string | null>;

  getConnectionStatus(): Promise<boolean>;

  disconnect(): Promise<void>;

  /** REQ-6/REQ-11 — lança se a sessão não estiver conectada (REQ-10: quem chama já deveria ter
   * checado `getConnectionStatus` antes, mas a implementação não confia cegamente nisso). */
  sendMessage(phone: string, text: string): Promise<void>;

  /** REQ-6 — imagem opcional da mensagem de abordagem; mesma regra de erro de `sendMessage`. */
  sendImageMessage(phone: string, imageUrl: string, caption: string): Promise<void>;

  /** specs/0361 REQ-6 — pergunta ao WhatsApp (`onWhatsApp`) se o número tem conta, SEM enviar mensagem. Nunca
   * lança: sessão desconectada, erro ou resposta depois de `timeoutMs` (padrão 5 s) viram `indisponivel`. */
  checkNumberOnWhatsApp(phone: string, timeoutMs?: number): Promise<WhatsAppNumberCheck>;

  /** Reabre a sessão da plataforma no boot, só se ela já tiver sido pareada antes (existe um
   * documento salvo); nunca lança — falha aqui não pode derrubar o boot do BFF. */
  restoreConnectedSession(): Promise<void>;
}
