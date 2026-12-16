import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { resolvePagination } from '../../../shared/http/pagination';
import { toInclusiveEndDate } from '../../../shared/utils/inclusive-end-date';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { ISupplierRepository } from '../../suppliers/domain/repositories/supplier.repository.interface';
import { IPurchaseOrderRepository } from '../domain/repositories/purchase-order.repository.interface';
import { IReceivePurchaseOrderService } from '../domain/services/i-receive-purchase-order.service';
import { recordAudit } from '../../audit-log/domain/audit-recorder';
import { purchaseOrderListQuerySchema, savePurchaseOrderSchema } from './purchase-order.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

const moneyFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (value: number) => moneyFormatter.format(value);
const itemsLabel = (count: number) => `${count} ${count === 1 ? 'item' : 'itens'}`;

/**
 * specs/0015-estoque-compras REQ-2/REQ-3/REQ-7 — pedidos de compra do restaurante do operador
 * logado. `PATCH .../receive` delega pra `ReceivePurchaseOrderService` (regra de REQ-3/REQ-7
 * isolada, testável sem HTTP).
 */
export class PurchaseOrdersController extends BaseRouter {
  constructor(
    private readonly purchaseOrderRepository: IPurchaseOrderRepository,
    private readonly receivePurchaseOrderService: IReceivePurchaseOrderService,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    private readonly rawMaterialRepository: IRawMaterialRepository,
    private readonly productRepository: IProductRepository,
    private readonly supplierRepository: ISupplierRepository,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    // specs/0021-papeis-operador REQ-3/T005 — pedidos de compra é `dono`/`gerente`.
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    // specs/0231-filtro-datas-contas-pedidos-compra REQ-2/REQ-4/REQ-5 (AC-2) — filtros opcionais
    // (ver `purchaseOrderListQuerySchema`); sem eles, default de `buildPurchaseOrderListQuery`
    // (em aberto + últimos 12 meses). `supplier` busca pelo NOME: o pedido só guarda
    // `supplierId`, então resolve antes os ids dos fornecedores DESTE restaurante que casam.
    // `page`/`pageSize` mesmo padrão de contas a pagar: omitidos, devolve a lista inteira
    // filtrada; informados, pagina e manda o total em `X-Total-Count`.
    application.get('/restaurants/me/purchase-orders', ...authenticated, async (req: Request, res: Response) => {
      const query = parseBody(purchaseOrderListQuerySchema, req.query ?? {});
      const filters = {
        from: query.from ? new Date(query.from) : undefined,
        to: query.to ? toInclusiveEndDate(query.to) : undefined,
        status: query.status,
        supplierIds: query.supplier ? await this.supplierRepository.findIdsByName(req.restaurantId!, query.supplier) : undefined,
      };
      const pagination = resolvePagination(query);
      if (!pagination) {
        res.json(200, await this.purchaseOrderRepository.listByRestaurant(req.restaurantId!, filters));
        return;
      }
      const { items, total } = await this.purchaseOrderRepository.listByRestaurantPage(req.restaurantId!, pagination, filters);
      res.header('X-Total-Count', String(total));
      res.json(200, items);
    });

    // AC-2 — status `aberto` e `totalValue` calculados na criação.
    application.post('/restaurants/me/purchase-orders', ...authenticated, async (req: Request, res: Response) => {
      const { supplierId, items } = parseBody(savePurchaseOrderSchema, req.body);
      await this.assertItemsTrackStock(req.restaurantId!, items);
      const order = await this.purchaseOrderRepository.create(req.restaurantId!, supplierId, items);
      // specs/0322 REQ-6 — pedido de compra (criar, editar, receber) aparece na Auditoria.
      const supplierName = await this.supplierName(supplierId);
      recordAudit(req, {
        area: 'financeiro',
        action: 'purchase_order.created',
        description: `Criou um pedido de compra para "${supplierName}" (${itemsLabel(items.length)}, ${money(order.totalValue)})`,
        target: { type: 'purchase_order', id: order.id, label: supplierName },
      });
      res.json(201, order);
    });

    // AC-3/AC-7
    application.patch(
      '/restaurants/me/purchase-orders/:id/receive',
      ...authenticated,
      async (req: Request, res: Response) => {
        const order = await this.receivePurchaseOrderService.receive(req.params.id, req.restaurantId!);
        const supplierName = await this.supplierName(order.supplierId);
        recordAudit(req, {
          area: 'financeiro',
          action: 'purchase_order.received',
          description: `Recebeu o pedido de compra de "${supplierName}" (${money(order.totalValue)}); o estoque foi somado`,
          target: { type: 'purchase_order', id: order.id, label: supplierName },
        });
        res.json(200, order);
      },
    );

    // specs/0138-ajustes-compras-faturamento-home-mapa REQ-2/REQ-3 (AC-2) — editar
    // fornecedor/itens de um pedido de compra ainda não recebido; 404 se o pedido não existe ou é
    // de outro restaurante, 409 se já está `recebido` (mesmo racional de atomicidade de
    // `ReceivePurchaseOrderService.receive`, compare-and-swap em `updateItemsIfNotReceived`).
    application.patch('/restaurants/me/purchase-orders/:id', ...authenticated, async (req: Request, res: Response) => {
      const { supplierId, items } = parseBody(savePurchaseOrderSchema, req.body);
      await this.assertItemsTrackStock(req.restaurantId!, items);

      const existing = await this.purchaseOrderRepository.findById(req.params.id);
      if (!existing || existing.restaurantId !== req.restaurantId) {
        throw new NotFoundError('Pedido de compra não encontrado');
      }

      const updated = await this.purchaseOrderRepository.updateItemsIfNotReceived(req.params.id, supplierId, items);
      if (!updated) {
        throw new ConflictError('Pedido de compra já foi recebido, não pode mais ser editado');
      }
      const supplierName = await this.supplierName(updated.supplierId);
      const changes = [];
      if (existing.supplierId !== updated.supplierId) {
        changes.push({ field: 'supplierId', label: 'Fornecedor', from: await this.supplierName(existing.supplierId), to: supplierName });
      }
      if (existing.items.length !== updated.items.length) {
        changes.push({ field: 'items', label: 'Itens', from: itemsLabel(existing.items.length), to: itemsLabel(updated.items.length) });
      }
      if (existing.totalValue !== updated.totalValue) {
        changes.push({ field: 'totalValue', label: 'Total', from: money(existing.totalValue), to: money(updated.totalValue) });
      }
      recordAudit(req, {
        area: 'financeiro',
        action: 'purchase_order.updated',
        description: `Editou o pedido de compra de "${supplierName}"`,
        target: { type: 'purchase_order', id: updated.id, label: supplierName },
        changes,
        onlyIfChanged: true,
      });
      res.json(200, updated);
    });
  }

  private async supplierName(supplierId: string): Promise<string> {
    // Só para o texto da Auditoria: falhar aqui nunca derruba a ação principal.
    try {
      const supplier = await this.supplierRepository.findById(supplierId);
      return supplier?.name ?? 'fornecedor';
    } catch {
      return 'fornecedor';
    }
  }

  /** Compra só faz sentido pra item que controla estoque: o recebimento não somaria saldo em nenhum outro caso. */
  private async assertItemsTrackStock(restaurantId: string, items: { rawMaterialId?: string; productId?: string }[]): Promise<void> {
    for (const item of items) {
      if (item.productId) {
        const product = await this.productRepository.findById(item.productId);
        if (!product || product.restaurantId !== restaurantId || !product.tracksStock) {
          throw new BadRequestError('Produto sem controle de estoque não pode ser incluído no pedido de compra');
        }
      } else if (item.rawMaterialId) {
        const material = await this.rawMaterialRepository.findById(item.rawMaterialId);
        if (!material || material.restaurantId !== restaurantId || !material.tracksStock) {
          throw new BadRequestError('Matéria-prima sem controle de estoque não pode ser incluída no pedido de compra');
        }
      }
    }
  }
}
