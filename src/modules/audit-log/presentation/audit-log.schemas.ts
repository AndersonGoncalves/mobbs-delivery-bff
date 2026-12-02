import { z } from 'zod';

import { AUDIT_AREAS } from '../domain/entities/audit-event.entity';

const isoDate = z.string().datetime({ offset: true, message: 'Data inválida' });

/** specs/0241 REQ-7 — filtros do relatório "Atividades". */
export const listAuditEventsQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  before: isoDate.optional(),
  operatorId: z.string().min(1).optional(),
  area: z.enum(AUDIT_AREAS as [string, ...string[]]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
