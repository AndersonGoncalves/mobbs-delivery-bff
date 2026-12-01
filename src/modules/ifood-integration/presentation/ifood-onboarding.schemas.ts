import { z } from 'zod';

/** specs/0236 REQ-2 — o dono informa só o Merchant ID (o app é o centralizado da plataforma). */
export const saveIFoodMerchantSchema = z.object({
  ifoodMerchantId: z.string().trim().min(1),
});

/** specs/0236 REQ-5 — painel da plataforma: Client ID/Secret próprios do restaurante são opcionais
 * (exceção/teste), mas vêm os dois juntos. */
export const saveIFoodCredentialsSchema = z
  .object({
    ifoodMerchantId: z.string().trim().min(1),
    ifoodClientId: z.string().trim().min(1).optional(),
    ifoodClientSecret: z.string().trim().min(1).optional(),
  })
  // specs/0237 — Secret sem Client ID não faz sentido; Client ID sem Secret só vale para manter o Secret já gravado
  // do MESMO Client ID (conferido na rota do painel da plataforma).
  .refine((data) => !data.ifoodClientSecret || Boolean(data.ifoodClientId), {
    message: 'Informe o Client ID e o Client Secret juntos, ou deixe os dois em branco para usar o app da plataforma',
  });

export type SaveIFoodCredentialsInput = z.infer<typeof saveIFoodCredentialsSchema>;

/** specs/0236 REQ-3 — mensagem quando o app da plataforma não está configurado no ambiente. */
export const IFOOD_PLATFORM_APP_MISSING_MESSAGE =
  'A integração com o iFood ainda não está disponível na plataforma. Fale com o suporte da BsDelivery.';
