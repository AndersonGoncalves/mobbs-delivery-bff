import type { Request, Response, Server } from 'restify';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { AuditArea } from '../domain/entities/audit-event.entity';
import { IAuditEventRepository } from '../domain/repositories/audit-event.repository.interface';
import { listAuditEventsQuerySchema } from './audit-log.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0241 REQ-7/REQ-9 — relatório "Atividades": só leitura e só para o dono (gerente com "Acesso total" passa
 * pelo `requireOperatorRole`). REQ-2: não existe rota de alteração nem de exclusão.
 */
export class AuditLogController extends BaseRouter {
  constructor(
    private readonly auditEventRepository: IAuditEventRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const ownerAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono'),
    ];

    application.get('/restaurants/me/audit-events', ...ownerAuthenticated, async (req: Request, res: Response) => {
      const query = parseBody(listAuditEventsQuerySchema, req.query ?? {});
      const items = await this.auditEventRepository.list({
        restaurantId: req.restaurantId!,
        from: query.from ? new Date(query.from) : undefined,
        to: query.to ? new Date(query.to) : undefined,
        before: query.before ? new Date(query.before) : undefined,
        operatorId: query.operatorId,
        area: query.area as AuditArea | undefined,
        limit: query.limit,
      });
      const nextBefore = items.length === query.limit ? items[items.length - 1].occurredAt.toISOString() : null;
      res.json(200, { items, nextBefore });
    });
  }
}
