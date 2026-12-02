import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { AuditFieldSpec, diffFields, recordAudit } from '../../audit-log/domain/audit-recorder';
import { paginationQuerySchema, resolvePagination } from '../../../shared/http/pagination';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IRawMaterialRepository } from '../domain/repositories/raw-material.repository.interface';
import { IStockMovementRepository } from '../domain/repositories/stock-movement.repository.interface';
import {
  listRawMaterialsQuerySchema,
  saveRawMaterialSchema,
  setRawMaterialActiveSchema,
  stockAdjustmentSchema,
} from './raw-material.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * REQ-5/REQ-7 (`specs/0007-cadastro-produtos`) — catálogo de matéria-prima do restaurante do
 * operador logado, rota de retaguarda (mesmo padrão de `restaurantOperatorMiddleware` de
 * `specs/0010`).
 *
 * Ampliado por `specs/0015-estoque-compras` REQ-5/REQ-6 (ajuste manual de estoque + histórico de
 * movimentações) — mesmo módulo, não um módulo `stock` separado (a movimentação sempre se refere
 * a um `RawMaterial` deste catálogo, ver "Notas de implementação" em
 * `specs/0015-estoque-compras/tasks.md`).
 */
/** specs/0241 — rótulos do registro de atividades (preço do adicional em reais). */
const RAW_MATERIAL_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  name: 'Nome',
  priceDelta: { label: 'Preço padrão', format: 'money' },
  unit: 'Unidade',
  minimumStockAlert: 'Estoque mínimo',
  description: 'Descrição',
  tracksStock: 'Controlar estoque',
  imageUrl: 'Imagem',
};

export class RawMaterialsController extends BaseRouter {
  constructor(
    private readonly rawMaterialRepository: IRawMaterialRepository,
    private readonly productRepository: IProductRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    private readonly stockMovementRepository: IStockMovementRepository,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    // specs/0021-papeis-operador REQ-3/T005 — estoque/matéria-prima é `dono`/`gerente`.
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    // specs/0026-selecao-clonar-excluir-busca-web REQ-7 — `name`/`isActive` filtram no servidor.
    application.get('/restaurants/me/raw-materials', ...authenticated, async (req: Request, res: Response) => {
      const query = parseBody(listRawMaterialsQuerySchema, req.query ?? {});
      const materials = await this.rawMaterialRepository.listByRestaurant(req.restaurantId!, {
        name: query.name,
        isActive: query.isActive === undefined ? undefined : query.isActive === 'true',
      });
      res.json(200, materials);
    });

    application.post('/restaurants/me/raw-materials', ...authenticated, async (req: Request, res: Response) => {
      const { name, priceDelta, unit, minimumStockAlert, description, tracksStock, imageUrl } = parseBody(saveRawMaterialSchema, req.body);
      const material = tracksStock === undefined
        ? await this.rawMaterialRepository.create(req.restaurantId!, name, priceDelta, unit, minimumStockAlert, description, undefined, imageUrl)
        : await this.rawMaterialRepository.create(req.restaurantId!, name, priceDelta, unit, minimumStockAlert, description, tracksStock, imageUrl);
      recordAudit(req, {
        area: 'cardapio', action: 'raw_material.created', description: `Criou a matéria-prima "${material.name}"`,
        target: { type: 'raw_material', id: material.id, label: material.name },
      });
      res.json(201, material);
    });

    application.put('/restaurants/me/raw-materials/:id', ...authenticated, async (req: Request, res: Response) => {
      const { name, priceDelta, unit, minimumStockAlert, description, tracksStock, imageUrl } = parseBody(saveRawMaterialSchema, req.body);
      const before = await this.findOwnedRawMaterial(req.params.id, req.restaurantId!);
      const material = tracksStock === undefined
        ? await this.rawMaterialRepository.update(req.params.id, name, priceDelta, unit, minimumStockAlert, description, undefined, imageUrl)
        : await this.rawMaterialRepository.update(req.params.id, name, priceDelta, unit, minimumStockAlert, description, tracksStock, imageUrl);
      const patch: Record<string, unknown> = { name, priceDelta, unit, minimumStockAlert, description, imageUrl };
      if (tracksStock !== undefined) patch.tracksStock = tracksStock;
      recordAudit(req, {
        area: 'cardapio', action: 'raw_material.updated', description: `Editou a matéria-prima "${material.name}"`,
        target: { type: 'raw_material', id: material.id, label: material.name },
        changes: diffFields(before as unknown as Record<string, unknown>, patch, RAW_MATERIAL_AUDIT_FIELDS),
        onlyIfChanged: true,
      });
      res.json(200, material);
    });

    // REQ-7: desativar (isActive: false) sem `confirmed` retorna 409 com os produtos afetados,
    // sem aplicar nada — a retaguarda mostra o aviso e só chama de novo (com `confirmed: true`)
    // se o operador confirmar mesmo assim. Ativar (isActive: true) nunca precisa de confirmação.
    application.patch(
      '/restaurants/me/raw-materials/:id/active',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { isActive, confirmed } = parseBody(setRawMaterialActiveSchema, req.body);
        const material = await this.findOwnedRawMaterial(req.params.id, req.restaurantId!);

        if (!isActive && !confirmed) {
          const affectedProducts = await this.productRepository.findActiveByRawMaterialId(
            req.restaurantId!,
            material.id,
          );
          if (affectedProducts.length > 0) {
            res.json(409, { requiresConfirmation: true, affectedProducts });
            return;
          }
        }

        const updated = await this.rawMaterialRepository.setActive(req.params.id, isActive);
        if (material.isActive !== isActive) {
          recordAudit(req, {
            area: 'cardapio', action: isActive ? 'raw_material.activated' : 'raw_material.deactivated',
            description: `${isActive ? 'Ativou' : 'Desativou'} a matéria-prima "${material.name}"`,
            target: { type: 'raw_material', id: material.id, label: material.name },
          });
        }
        res.json(200, updated);
      },
    );

    // specs/0015-estoque-compras REQ-5/AC-5 — ajuste manual (entrada ou saída, com motivo),
    // independente de um `PurchaseOrder`. `type` grava o sentido do movimento direto (não
    // `ajuste`, ver nota em `stock-movement.entity.ts`).
    application.post(
      '/restaurants/me/raw-materials/:id/stock-adjustment',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { type, quantity, reason } = parseBody(stockAdjustmentSchema, req.body);
        const material = await this.findOwnedRawMaterial(req.params.id, req.restaurantId!);

        const updatedMaterial = type === 'entrada'
          ? await this.rawMaterialRepository.incrementStock(material.id, quantity)
          : await this.decrementRawMaterial(material.id, quantity, material.currentStock);
        const movement = await this.stockMovementRepository.create({
          restaurantId: req.restaurantId!,
          rawMaterialId: material.id,
          type,
          quantity,
          reason,
          createdBy: req.user?.uid,
        });
        recordAudit(req, {
          area: 'cardapio', action: 'raw_material.stock_adjusted',
          description: `Ajustou o estoque de "${material.name}" (${type} de ${quantity}): ${material.currentStock} → ${updatedMaterial.currentStock} ${material.unit}`,
          target: { type: 'raw_material', id: material.id, label: material.name },
          reason,
        });
        res.json(201, { rawMaterial: updatedMaterial, movement });
      },
    );

    // specs/0015-estoque-compras REQ-6/AC-6 — histórico cronológico (mais antiga primeiro).
    // Achado de auditoria pré-produção (31/10/2026) — "listas sem paginação em financeiro,
    // clientes e estoque": `page`/`pageSize` OPCIONAIS, mesmo padrão de `/restaurants/me/products`.
    application.get(
      '/restaurants/me/raw-materials/:id/movements',
      ...authenticated,
      async (req: Request, res: Response) => {
        await this.findOwnedRawMaterial(req.params.id, req.restaurantId!);
        const query = parseBody(paginationQuerySchema, req.query ?? {});
        const pagination = resolvePagination(query);
        if (!pagination) {
          res.json(200, await this.stockMovementRepository.listByRawMaterial(req.params.id));
          return;
        }
        const { items, total } = await this.stockMovementRepository.listByRawMaterialPage(req.params.id, pagination);
        res.header('X-Total-Count', String(total));
        res.json(200, items);
      },
    );

    // specs/0026-selecao-clonar-excluir-busca-web REQ-4/REQ-5/REQ-6 — exclusão REAL, só "dono",
    // bloqueada sem confirmação possível se já foi referenciada por algum produto (ativo ou não).
    const ownerOnly: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono'),
    ];
    application.del('/restaurants/me/raw-materials/:id', ...ownerOnly, async (req: Request, res: Response) => {
      const material = await this.findOwnedRawMaterial(req.params.id, req.restaurantId!);
      const usageCount = await this.productRepository.countAnyByRawMaterialId(req.restaurantId!, material.id);
      if (usageCount > 0) {
        throw new ConflictError('Matéria-prima já foi usada em algum produto e não pode ser excluída');
      }
      await this.rawMaterialRepository.remove(material.id);
      recordAudit(req, {
        area: 'cardapio', action: 'raw_material.deleted', description: `Excluiu a matéria-prima "${material.name}"`,
        target: { type: 'raw_material', id: material.id, label: material.name },
      });
      res.send(204);
    });
  }

  private async findOwnedRawMaterial(id: string, restaurantId: string) {
    const material = await this.rawMaterialRepository.findById(id);
    if (!material || material.restaurantId !== restaurantId) {
      throw new NotFoundError('Matéria-prima não encontrada');
    }
    return material;
  }

  private async decrementRawMaterial(id: string, quantity: number, currentStock: number) {
    if (!(await this.rawMaterialRepository.decrementStockIfAvailable(id, quantity, false))) {
      throw new BadRequestError(`Estoque insuficiente. Saldo atual: ${currentStock}`);
    }
    const updated = await this.rawMaterialRepository.findById(id);
    if (!updated) throw new NotFoundError('Matéria-prima não encontrada');
    return updated;
  }
}
