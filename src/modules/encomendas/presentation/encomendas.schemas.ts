import { z } from 'zod';

import { orderItemSchema } from '../../orders/presentation/orders.schemas';

/**
 * specs/0250 REQ-2 — cliente, retirada e ao menos um item obrigatórios. Item no mesmo formato do
 * pedido (`orderItemSchema`): o preço é revalidado só na finalização do PDV, como todo rascunho.
 */
export const saveEncomendaSchema = z.object({
  customerId: z.string().min(1).optional().nullable().transform((value) => value ?? undefined),
  customerName: z.string().trim().min(1, 'Informe o nome do cliente'),
  customerPhone: z.string().trim().min(1, 'Informe o telefone do cliente'),
  pickupAt: z.string().datetime({ offset: true, message: 'Informe a data e a hora de retirada' }),
  items: z.array(orderItemSchema).min(1, 'Inclua ao menos um item'),
  notes: z.string().trim().optional().nullable().transform((value) => value || undefined),
});

export const listEncomendasQuerySchema = z.object({
  status: z.enum(['pendente', 'convertida', 'cancelada']).optional(),
});
