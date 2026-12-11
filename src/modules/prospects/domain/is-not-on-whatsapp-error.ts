/**
 * specs/0278-prospeccao-filtro-erros REQ-4 — reconhece a falha "O número X não está registrado no WhatsApp"
 * (`PlatformWhatsAppConnectionService.resolveRecipientJid`): o número não tem WhatsApp, então reenviar nunca funciona.
 * As demais falhas (ex. "O WhatsApp não respondeu…") podem dar certo numa nova tentativa.
 */
export function isNotOnWhatsAppError(message: string): boolean {
  return /não está registrado no WhatsApp/i.test(message);
}
