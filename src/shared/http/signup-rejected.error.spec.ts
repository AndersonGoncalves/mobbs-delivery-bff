import type { Request, Response } from 'restify';

import { handleError } from './error.handler';
import { signupRejected } from './signup-rejected.error';

describe('signupRejected (specs/0361 REQ-6/REQ-7/REQ-8)', () => {
  it.each([
    ['WHATSAPP_NOT_FOUND' as const, 400, 'Este número não tem WhatsApp. Confira o número.'],
    ['WHATSAPP_IN_USE' as const, 409, 'Este WhatsApp já tem uma loja cadastrada. Para abrir outra, fale com o suporte.'],
    ['SIGNUP_IP_LIMIT' as const, 429, 'Muitos cadastros deste local hoje. Tente amanhã ou fale com o suporte.'],
    ['DISPOSABLE_EMAIL' as const, 400, 'Use um e-mail permanente.'],
  ])('%s → %i com a mensagem e o code no corpo', (code, status, message) => {
    const error = signupRejected(code);
    const done = jest.fn();

    handleError({} as Request, {} as Response, error as never, done);

    expect(error.statusCode).toBe(status);
    expect((error as unknown as { toJSON: () => unknown }).toJSON()).toEqual({ message, code });
    expect(done).toHaveBeenCalled();
  });
});
