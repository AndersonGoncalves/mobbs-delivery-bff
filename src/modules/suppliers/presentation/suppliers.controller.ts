import type { Request, Response, Server } from 'restify';
import { ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { ISupplierRepository } from '../domain/repositories/supplier.repository.interface';
import { AuditFieldSpec, diffFields, recordAudit } from '../../audit-log/domain/audit-recorder';

/** specs/0242 — o que impede excluir um fornecedor (pedido de compra ou conta a pagar ligados a ele). */
export interface SupplierUsageCheck {
  existsBySupplier(restaurantId: string, supplierId: string): Promise<boolean>;
}
import { saveSupplierSchema, setSupplierActiveSchema } from './supplier.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** specs/0322 REQ-6 — rótulos da Auditoria ao editar fornecedor. */
const SUPPLIER_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  name: 'Nome',
  document: 'CPF/CNPJ',
  phone: 'Telefone',
  email: 'E-mail',
};

/**
 * specs/0015-estoque-compras REQ-1 — fornecedores do restaurante do operador logado, mesmo
 * padrão de isolamento `restaurants.me.*` já usado em `raw-materials`/`financeiro`.
 */
export class SuppliersController extends BaseRouter {
  constructor(
    private readonly supplierRepository: ISupplierRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    // specs/0242 — pedidos de compra e contas a pagar que referenciam o fornecedor.
    private readonly supplierUsageChecks: SupplierUsageCheck[] = [],
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    // specs/0021-papeis-operador REQ-3/T005 — fornecedores (compras) é `dono`/`gerente`.
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];

    // AC-1
    application.get('/restaurants/me/suppliers', ...authenticated, async (req: Request, res: Response) => {
      const suppliers = await this.supplierRepository.listByRestaurant(req.restaurantId!);
      res.json(200, suppliers);
    });

    // AC-1
    application.post('/restaurants/me/suppliers', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(saveSupplierSchema, req.body);
      const supplier = await this.supplierRepository.create(req.restaurantId!, payload);
      // specs/0322 REQ-6 — cadastro de fornecedor aparece na Auditoria.
      recordAudit(req, {
        area: 'financeiro',
        action: 'supplier.created',
        description: `Cadastrou o fornecedor "${supplier.name}"${supplier.document ? ` (${supplier.document})` : ''}`,
        target: { type: 'supplier', id: supplier.id, label: supplier.name },
      });
      res.json(201, supplier);
    });

    // REQ-1 (editar)
    application.put('/restaurants/me/suppliers/:id', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(saveSupplierSchema, req.body);
      const before = await this.findOwnedSupplier(req.params.id, req.restaurantId!);
      const supplier = await this.supplierRepository.update(req.params.id, payload);
      recordAudit(req, {
        area: 'financeiro',
        action: 'supplier.updated',
        description: `Editou o fornecedor "${supplier.name}"`,
        target: { type: 'supplier', id: supplier.id, label: supplier.name },
        changes: diffFields(before as unknown as Record<string, unknown>, payload as unknown as Record<string, unknown>, SUPPLIER_AUDIT_FIELDS),
        onlyIfChanged: true,
      });
      res.json(200, supplier);
    });

    // REQ-1 (desativar)
    application.patch(
      '/restaurants/me/suppliers/:id/active',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { isActive } = parseBody(setSupplierActiveSchema, req.body);
        const existing = await this.findOwnedSupplier(req.params.id, req.restaurantId!);
        const supplier = await this.supplierRepository.setActive(req.params.id, isActive);
        if (existing.isActive !== isActive) {
          recordAudit(req, {
            area: 'financeiro',
            action: isActive ? 'supplier.activated' : 'supplier.deactivated',
            description: `${isActive ? 'Reativou' : 'Desativou'} o fornecedor "${existing.name}"`,
            target: { type: 'supplier', id: existing.id, label: existing.name },
          });
        }
        res.json(200, supplier);
      },
    );

    // specs/0242 REQ-3/REQ-4 — só fornecedor sem pedido de compra nem conta a pagar ligados (o histórico nunca perde
    // a referência); com vínculo, a orientação é desativar.
    application.del('/restaurants/me/suppliers/:id', ...authenticated, async (req: Request, res: Response) => {
      const supplier = await this.findOwnedSupplier(req.params.id, req.restaurantId!);
      for (const check of this.supplierUsageChecks) {
        if (await check.existsBySupplier(req.restaurantId!, supplier.id)) {
          throw new ConflictError('Este fornecedor tem pedidos de compra ou contas a pagar. Desative-o em vez de excluir.');
        }
      }
      await this.supplierRepository.delete(supplier.id);
      recordAudit(req, {
        area: 'financeiro',
        action: 'supplier.deleted',
        description: `Excluiu o fornecedor "${supplier.name}"${supplier.document ? ` (${supplier.document})` : ''}`,
        target: { type: 'supplier', id: supplier.id, label: supplier.name },
      });
      res.send(204);
    });
  }

  private async findOwnedSupplier(id: string, restaurantId: string) {
    const supplier = await this.supplierRepository.findById(id);
    if (!supplier || supplier.restaurantId !== restaurantId) {
      throw new NotFoundError('Fornecedor não encontrado');
    }
    return supplier;
  }
}
