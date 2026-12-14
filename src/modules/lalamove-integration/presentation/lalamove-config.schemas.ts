import { z } from 'zod';

/** specs/0307 REQ-1 — `apiSecret` vazio ao editar = mantém o que já está salvo. */
export const saveLalamoveConfigSchema = z.object({
  apiKey: z.string().trim().min(1, 'Informe a API key da Lalamove'),
  apiSecret: z.string().trim().optional(),
  pickupAddress: z.string().trim().optional(),
  serviceType: z.string().trim().optional(),
});

export const dispatchLalamoveSchema = z.object({
  quotationId: z.string().trim().min(1),
});
