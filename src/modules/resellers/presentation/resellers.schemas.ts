import { z } from 'zod';
import { accountCredentialsSchema } from '../../../shared/auth/account-credentials.schema';

/** specs/0189-painel-revenda REQ-2. */
export const createResellerSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().email(),
  phone: z.string().trim().min(1),
});

/** Ajuste explícito do usuário (02/11/2026) — autocadastro público do revendedor
 * (`POST /reseller/signup`): e-mail vem do token Firebase já autenticado (`req.user.email`),
 * nunca do corpo da requisição — só nome/telefone aqui. */
/** specs/0205-comissao-revendedor REQ-18 — rejeita no servidor, nunca confia só na UI (scroll +
 * checkbox do `/revenda/cadastro`). `z.literal(true)` — só aceita exatamente `true`. */
export const resellerSignupSchema = z.object({
  name: z.string().trim().min(1),
  phone: z.string().trim().min(1),
  contractAccepted: z.literal(true),
});

/** specs/0378 REQ-2 — cadastro de revendedor que também cria a conta no Firebase (rota pública). */
export const resellerSignupWithAccountSchema = resellerSignupSchema.merge(accountCredentialsSchema);

export const setResellerActiveSchema = z.object({
  isActive: z.boolean(),
});

/** REQ-6 — só `establishmentName` obrigatório (plan.md decisão 1). */
export const resellerProspectInputSchema = z.object({
  establishmentName: z.string().trim().min(1),
  phone: z.string().trim().min(1).optional(),
  address: z.string().trim().min(1).optional(),
  notes: z.string().trim().min(1).optional(),
});

/** specs/0361 REQ-19 — admin aprova ou recusa o autocadastro do revendedor. */
export const resellerApprovalSchema = z.object({
  decision: z.enum(['aprovar', 'recusar']),
});

/** Pedido explícito do usuário (follow-up) — dados bancários autoatendidos. */
export const updateResellerPixKeySchema = z.object({
  pixKey: z.string().trim().min(1),
});

/** specs/0309 REQ-1 — WhatsApp só DDD + número (mesma regra de `support.controller.ts`). */
export const resellerSupportContactSchema = z.object({
  whatsapp: z.string().trim().regex(/^[1-9]\d{9,10}$/, 'Informe o WhatsApp com DDD, somente números'),
  email: z.string().trim().max(254).email().optional().or(z.literal('').transform(() => undefined)),
  businessHours: z.string().trim().min(1).max(200),
});

/** specs/0309 REQ-2 — aceite validado no servidor (mesmo padrão de `resellerSignupSchema`). */
export const resellerSupportAddendumSchema = z.object({
  accepted: z.literal(true),
  version: z.string().trim().min(1),
});

/** specs/0309 REQ-5 — `revendedor_inativado` é só do sistema (REQ-6); "outro" exige a observação. */
export const endSupportAgreementSchema = z
  .object({
    reason: z.enum(['pedido_revendedor', 'pedido_restaurante', 'qualidade', 'outro']),
    note: z.string().trim().max(500).optional(),
  })
  .refine((input) => input.reason !== 'outro' || Boolean(input.note), { message: 'Descreva o motivo', path: ['note'] });

/** specs/0309 REQ-8 — percentual em pontos-base (4000 = 40%). */
export const resellerProgramSettingsSchema = z.object({
  supportRateBps: z.number().int().min(0).max(10000),
});
