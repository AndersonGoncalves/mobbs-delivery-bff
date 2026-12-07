import { ConflictError } from 'restify-errors';
import { IProductRepository } from '../../../catalog/domain/repositories/product.repository.interface';
import { IRawMaterialRepository } from '../../../raw-materials/domain/repositories/raw-material.repository.interface';
import { IStockMovementRepository } from '../../../raw-materials/domain/repositories/stock-movement.repository.interface';
import { IOrderItem } from '../entities/order.entity';
import { StockReservationService } from './stock-reservation.service';

function buildItem(overrides: Partial<IOrderItem> = {}): IOrderItem {
  return {
    id: 'item-1', productId: 'product-main', productName: 'Pizza', quantity: 2, unitPrice: 25,
    selections: [], ...overrides,
  };
}

describe('StockReservationService (specs/0108)', () => {
  function setup() {
    const productRepository = {
      findById: jest.fn().mockImplementation(async (id: string) => ({
        id, restaurantId: 'r-1', tracksStock: true, stockQuantity: 10,
      })),
      // Achado crítico de auditoria (2026-10-31) — "N+1 sequencial por item/adicional":
      // `reserveOrderItems` agora busca produtos/matérias-primas em lote (`findManyByIds`), não
      // mais um `findById` por item/adicional; mesmo dado de `findById` acima, só em lote.
      findManyByIds: jest.fn().mockImplementation(async (ids: string[]) => ids.map((id) => ({ id, restaurantId: 'r-1', tracksStock: true, stockQuantity: 10 }))),
      decrementStockIfAvailable: jest.fn().mockResolvedValue(true),
      restoreStock: jest.fn().mockResolvedValue(true),
    } as unknown as IProductRepository;
    const rawMaterialRepository = {
      findById: jest.fn().mockImplementation(async (id: string) => ({
        id, restaurantId: 'r-1', tracksStock: true, currentStock: 10,
      })),
      findManyByIds: jest.fn().mockImplementation(async (ids: string[]) => ids.map((id) => ({ id, restaurantId: 'r-1', tracksStock: true, currentStock: 10 }))),
      decrementStockIfAvailable: jest.fn().mockResolvedValue(true),
      incrementStock: jest.fn().mockResolvedValue({}),
    } as unknown as IRawMaterialRepository;
    const operations = new Map<string, { id: string; operationId: string; quantity: number; type: string }>();
    const movementRepository = {
      findByOperationId: jest.fn().mockImplementation(async (_restaurantId: string, operationId: string) => operations.get(operationId) ?? null),
      findManyByOperationIds: jest.fn().mockImplementation(async (_restaurantId: string, operationIds: string[]) =>
        operationIds.map((operationId) => operations.get(operationId)).filter((movement): movement is NonNullable<typeof movement> => !!movement)),
      updateReasonByOperationIds: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockImplementation(async (input: { operationId: string; quantity: number; type: string }) => {
        const movement = { id: `movement-${operations.size + 1}`, ...input };
        operations.set(input.operationId, movement);
        return movement;
      }),
    } as unknown as IStockMovementRepository;
    const service = new StockReservationService(productRepository, rawMaterialRepository, movementRepository);
    return { productRepository, rawMaterialRepository, movementRepository, operations, service };
  }

  it('reserves main product and nested product/raw-material options multiplied by parent quantity', async () => {
    const { productRepository, rawMaterialRepository, service } = setup();
    const item = buildItem({ selections: [{
      groupName: 'Tamanho', optionName: 'Grande', priceDelta: 0, linkedProductId: 'product-drink',
      rawMaterialId: 'raw-cheese',
      nestedSelections: [{ groupName: 'Extra', optionName: 'Bacon', priceDelta: 0, rawMaterialId: 'raw-bacon' }],
    }] });

    const [reserved] = await service.reserveOrderItems('r-1', [item], true, 'order-1', 'request-1');

    expect(productRepository.decrementStockIfAvailable).toHaveBeenCalledWith('product-main', 2);
    expect(productRepository.decrementStockIfAvailable).toHaveBeenCalledWith('product-drink', 2);
    expect(rawMaterialRepository.decrementStockIfAvailable).toHaveBeenCalledWith('raw-cheese', 2);
    expect(rawMaterialRepository.decrementStockIfAvailable).toHaveBeenCalledWith('raw-bacon', 2);
    expect(reserved.stockReservations).toHaveLength(4);
  });

  // specs/0249 S44 — histórico de estoque mostra "Venda — Pedido #N" em vez do código interno.
  it('specs/0249 S44: com o número do pedido (mesa), grava "Venda — Pedido #N" na saída', async () => {
    const { movementRepository, service } = setup();

    await service.reserveOrderItems('r-1', [buildItem()], true, 'order-1', 'request-1', 15);

    expect(movementRepository.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'saida', reason: 'Venda — Pedido #15' }));
  });

  it('specs/0249 S44: aumentar quantidade na mesa grava "Venda — Pedido #N"', async () => {
    const { movementRepository, service } = setup();
    const [reserved] = await service.reserveOrderItems('r-1', [buildItem()], true, 'order-1', 'request-1', 15);
    (movementRepository.create as jest.Mock).mockClear();

    await service.resizeItemReservations('r-1', 'order-1', reserved, 1, 'resize-1', 15);

    expect(movementRepository.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'saida', quantity: 1, reason: 'Venda — Pedido #15' }));
  });

  it('specs/0249 S44: sem número (checkout), grava o texto provisório e labelOrderReservations troca só pelas operações do pedido', async () => {
    const { movementRepository, service } = setup();
    const [reserved] = await service.reserveOrderItems('r-1', [buildItem()], true, 'order-1', 'request-1');
    expect(movementRepository.create).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Reserva — pedido order-1' }));

    await service.labelOrderReservations('r-1', 'order-1', 15, [reserved]);

    expect(movementRepository.updateReasonByOperationIds).toHaveBeenCalledWith(
      'r-1',
      [reserved.stockReservations![0].operationId],
      'Reserva — pedido order-1',
      'Venda — Pedido #15',
    );
  });

  it('specs/0249 S44: labelOrderReservations não faz nada sem reservas e nunca derruba a venda se falhar', async () => {
    const { movementRepository, service } = setup();
    await service.labelOrderReservations('r-1', 'order-1', 15, [buildItem()]);
    expect(movementRepository.updateReasonByOperationIds).not.toHaveBeenCalled();

    (movementRepository.updateReasonByOperationIds as jest.Mock).mockRejectedValueOnce(new Error('mongo fora'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const reserved = buildItem({ stockReservations: [{ resourceType: 'product', resourceId: 'p', unitsPerItem: 1, quantity: 1, operationId: 'op-1' }] });
    await expect(service.labelOrderReservations('r-1', 'order-1', 15, [reserved])).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('does nothing when restaurant stock control is disabled', async () => {
    const { productRepository, service } = setup();

    const [unchanged] = await service.reserveOrderItems('r-1', [buildItem()], false, 'order-1', 'request-1');

    expect(productRepository.decrementStockIfAvailable).not.toHaveBeenCalled();
    expect(unchanged.stockReservations).toBeUndefined();
  });

  it('compensates earlier resources when a later resource cannot be reserved', async () => {
    const { productRepository, rawMaterialRepository, service } = setup();
    (rawMaterialRepository.decrementStockIfAvailable as jest.Mock).mockResolvedValue(false);
    const item = buildItem({ selections: [{ groupName: 'Extra', optionName: 'Queijo', priceDelta: 0, rawMaterialId: 'raw-cheese' }] });

    await expect(service.reserveOrderItems('r-1', [item], true, 'order-1', 'request-1')).rejects.toBeInstanceOf(ConflictError);

    expect(productRepository.decrementStockIfAvailable).toHaveBeenCalledWith('product-main', 2);
    expect(productRepository.restoreStock).toHaveBeenCalledWith('product-main', 2);
  });

  it('restores each reservation at most once on repeated cancellation', async () => {
    const { productRepository, service } = setup();
    const [reserved] = await service.reserveOrderItems('r-1', [buildItem()], true, 'order-1', 'request-1');

    await service.releaseOrderReservations('r-1', 'order-1', [reserved]);
    await service.releaseOrderReservations('r-1', 'order-1', [reserved]);

    expect(productRepository.restoreStock).toHaveBeenCalledTimes(1);
    expect(productRepository.restoreStock).toHaveBeenCalledWith('product-main', 2);
  });

  // Achado crítico de auditoria pré-produção (31/10/2026) — "reserva de estoque no checkout:
  // N+1 sequencial por item/adicional": independente de quantos itens/adicionais o pedido tenha,
  // as checagens de leitura (rastreia estoque? já existe reserva?) rodam em lote, UMA vez pra
  // TODO o pedido — nunca mais uma vez por item/adicional.
  it('achado de auditoria (2026-10-31): busca produtos/matérias-primas e reservas existentes em lote, uma vez por pedido (não uma vez por item/adicional)', async () => {
    const { productRepository, rawMaterialRepository, movementRepository, service } = setup();
    const items = [
      buildItem({ id: 'item-1', productId: 'product-a', selections: [{ groupName: 'Extra', optionName: 'Queijo', priceDelta: 0, rawMaterialId: 'raw-cheese' }] }),
      buildItem({ id: 'item-2', productId: 'product-b', selections: [{ groupName: 'Extra', optionName: 'Bacon', priceDelta: 0, rawMaterialId: 'raw-bacon' }] }),
      buildItem({ id: 'item-3', productId: 'product-c', selections: [{ groupName: 'Extra', optionName: 'Molho', priceDelta: 0, rawMaterialId: 'raw-sauce' }] }),
    ];

    const reserved = await service.reserveOrderItems('r-1', items, true, 'order-1', 'request-1');

    expect(productRepository.findManyByIds).toHaveBeenCalledTimes(1);
    expect(rawMaterialRepository.findManyByIds).toHaveBeenCalledTimes(1);
    expect(movementRepository.findManyByOperationIds).toHaveBeenCalledTimes(1);
    expect((productRepository.findManyByIds as jest.Mock).mock.calls[0][0].sort()).toEqual(['product-a', 'product-b', 'product-c']);
    expect((rawMaterialRepository.findManyByIds as jest.Mock).mock.calls[0][0].sort()).toEqual(['raw-bacon', 'raw-cheese', 'raw-sauce']);
    expect(reserved).toHaveLength(3);
    expect(reserved.every((item) => item.stockReservations?.length === 2)).toBe(true);
  });

  it('achado de auditoria (2026-10-31): retry da MESMA tentativa (reserva existente, sem rollback) reaproveita a reserva sem gerar operationId novo', async () => {
    const { productRepository, service } = setup();
    const item = buildItem();

    const [first] = await service.reserveOrderItems('r-1', [item], true, 'order-1', 'request-1');
    (productRepository.decrementStockIfAvailable as jest.Mock).mockClear();
    const [second] = await service.reserveOrderItems('r-1', [item], true, 'order-1', 'request-1');

    expect(productRepository.decrementStockIfAvailable).not.toHaveBeenCalled();
    expect(second.stockReservations?.[0].operationId).toBe(first.stockReservations?.[0].operationId);
  });

  it('releases only reservations not attached to a concurrent idempotent order', async () => {
    const { productRepository, service } = setup();
    const shared = { resourceType: 'product' as const, resourceId: 'product-main', unitsPerItem: 1, quantity: 2, operationId: 'shared' };
    const orphan = { resourceType: 'product' as const, resourceId: 'product-extra', unitsPerItem: 1, quantity: 2, operationId: 'orphan' };

    await service.releaseReservationsNotAttachedToOrder(
      'r-1',
      'losing-order',
      [buildItem({ stockReservations: [shared, orphan] })],
      [buildItem({ stockReservations: [shared] })],
    );

    expect(productRepository.restoreStock).toHaveBeenCalledTimes(1);
    expect(productRepository.restoreStock).toHaveBeenCalledWith('product-extra', 2);
  });
});
