import { OrderModel } from '../models/order.mongoose.model';
import { OrderMongooseRepository } from './order.mongoose.repository';

// specs/0249 REQ-77 (QA S77) — mock do Model, mesmo padrão-exceção de order.mongoose.repository.spec.ts: aqui é a
// leitura do histórico salvo antes da substituição de `fiscal` que precisa ser validada.
jest.mock('../models/order.mongoose.model', () => ({
  OrderModel: { findById: jest.fn(), findByIdAndUpdate: jest.fn() },
}));

function mockSavedFiscal(fiscal: unknown) {
  (OrderModel.findById as jest.Mock).mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(fiscal ? { fiscal } : {}) }) });
  (OrderModel.findByIdAndUpdate as jest.Mock).mockReturnValue({
    lean: jest.fn().mockResolvedValue({ _id: 'o-1', items: [], statusHistory: [], createdAt: new Date() }),
  });
}

describe('OrderMongooseRepository.updateFiscal (specs/0249 REQ-77)', () => {
  it('reemissão autorizada mantém a rejeição anterior no `$set`', async () => {
    mockSavedFiscal({ status: 'pendente', rejections: [{ reason: 'Rejeição 704', at: '2026-12-04T14:00:00.000Z' }] });

    await new OrderMongooseRepository().updateFiscal('o-1', { status: 'emitido', ref: 'o-1' });

    expect(OrderModel.findByIdAndUpdate).toHaveBeenCalledWith(
      'o-1',
      { $set: { fiscal: { status: 'emitido', ref: 'o-1', rejections: [{ reason: 'Rejeição 704', at: '2026-12-04T14:00:00.000Z' }] } } },
      { new: true },
    );
  });

  it('rejeição nova é acrescentada ao histórico', async () => {
    mockSavedFiscal({ status: 'pendente' });

    await new OrderMongooseRepository().updateFiscal('o-1', { status: 'rejeitado', rejectedReason: 'Rejeição 539' });

    const [, update] = (OrderModel.findByIdAndUpdate as jest.Mock).mock.calls.at(-1);
    expect(update.$set.fiscal.rejections).toEqual([{ reason: 'Rejeição 539', at: expect.any(String) }]);
  });
});
