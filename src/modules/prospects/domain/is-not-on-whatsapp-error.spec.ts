import { isNotOnWhatsAppError } from './is-not-on-whatsapp-error';

describe('isNotOnWhatsAppError (specs/0278 REQ-4)', () => {
  it('reconhece o número sem WhatsApp e ignora as demais falhas', () => {
    expect(isNotOnWhatsAppError('O número 5588981951554 não está registrado no WhatsApp')).toBe(true);
    expect(isNotOnWhatsAppError('O WhatsApp não respondeu; a mensagem pode ter sido enviada. Confira antes de reenviar.')).toBe(false);
    expect(isNotOnWhatsAppError('Prospect sem telefone válido')).toBe(false);
  });
});
