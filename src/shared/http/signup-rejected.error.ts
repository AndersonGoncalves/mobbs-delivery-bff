import { BadRequestError, ConflictError, TooManyRequestsError } from 'restify-errors';

/**
 * specs/0361 REQ-6/REQ-7/REQ-8 — recusas do cadastro (loja e revendedor). O `code` vai no corpo da resposta
 * (`error.handler.ts`) para a web saber em que campo mostrar a mensagem.
 */
export type SignupRejectedCode =
  | 'WHATSAPP_NOT_FOUND' | 'WHATSAPP_IN_USE' | 'SIGNUP_IP_LIMIT' | 'DISPOSABLE_EMAIL'
  // specs/0378 REQ-5 — o cadastro cria a conta no Firebase: e-mail que já tem conta, senha fraca ou e-mail inválido.
  | 'EMAIL_HAS_ACCOUNT' | 'WEAK_PASSWORD' | 'INVALID_EMAIL';

const MESSAGES: Record<SignupRejectedCode, string> = {
  WHATSAPP_NOT_FOUND: 'Este número não tem WhatsApp. Confira o número.',
  WHATSAPP_IN_USE: 'Este WhatsApp já tem uma loja cadastrada. Para abrir outra, fale com o suporte.',
  SIGNUP_IP_LIMIT: 'Muitos cadastros deste local hoje. Tente amanhã ou fale com o suporte.',
  DISPOSABLE_EMAIL: 'Use um e-mail permanente.',
  EMAIL_HAS_ACCOUNT: 'Este e-mail já tem conta. Entre com ele para continuar o cadastro.',
  WEAK_PASSWORD: 'A senha precisa ter pelo menos 6 caracteres.',
  INVALID_EMAIL: 'Confira o e-mail.',
};

export type SignupRejectedError = (BadRequestError | ConflictError | TooManyRequestsError) & { signupCode: SignupRejectedCode };

export function signupRejected(code: SignupRejectedCode): SignupRejectedError {
  const message = MESSAGES[code];
  const error = (
    code === 'WHATSAPP_IN_USE' || code === 'EMAIL_HAS_ACCOUNT' ? new ConflictError(message)
      : code === 'SIGNUP_IP_LIMIT' ? new TooManyRequestsError(message)
        : new BadRequestError(message)
  ) as SignupRejectedError;
  error.name = 'SignupRejectedError';
  error.signupCode = code;
  return error;
}
