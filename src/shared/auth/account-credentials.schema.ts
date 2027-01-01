import { z } from 'zod';

/**
 * specs/0378 — e-mail e senha do cadastro que cria a conta no Firebase pelo BFF (loja e revendedor). A senha só passa
 * pela requisição: nunca é gravada no banco nem registrada em log. Mínimo 6 = regra do próprio Firebase.
 */
export const accountCredentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(6).max(128),
});
