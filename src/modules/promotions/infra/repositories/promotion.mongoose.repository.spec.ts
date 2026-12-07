import { PromotionModel } from '../models/promotion.mongoose.model';
import { PromotionMongooseRepository } from './promotion.mongoose.repository';

// specs/0249 S22 — agendamento gravado/lido pelo repositório; esvaziar na edição apaga de verdade.
describe('PromotionMongooseRepository — agendamento (specs/0249 S22)', () => {
  const storedDoc = {
    _id: 'promo-1', restaurantId: 'r-1', name: 'Happy hour', discountPercentage: 10, productIds: ['p-1'], isActive: true,
    startDate: new Date('2026-12-01T03:00:00.000Z'), createdAt: new Date('2026-12-01T03:00:00.000Z'),
  };
  const input = { name: 'Happy hour', discountPercentage: 10, productIds: ['p-1'], isActive: true, startDate: '2026-12-01T03:00:00.000Z' };

  afterEach(() => jest.restoreAllMocks());

  function mockUpdate(result: object) {
    return jest.spyOn(PromotionModel, 'findByIdAndUpdate').mockReturnValue({ lean: jest.fn().mockResolvedValue(result) } as never);
  }

  it('grava dias e faixa e devolve na entidade', async () => {
    const spy = mockUpdate({ ...storedDoc, activeDays: ['friday'], scheduleStartTime: '22:00', scheduleEndTime: '02:00' });
    const promotion = await new PromotionMongooseRepository().update('promo-1', { ...input, activeDays: ['friday'], scheduleStartTime: '22:00', scheduleEndTime: '02:00' });

    expect(spy.mock.calls[0][1]).toEqual(expect.objectContaining({
      $set: expect.objectContaining({ activeDays: ['friday'], scheduleStartTime: '22:00', scheduleEndTime: '02:00' }),
    }));
    expect(promotion).toEqual(expect.objectContaining({ activeDays: ['friday'], scheduleStartTime: '22:00', scheduleEndTime: '02:00' }));
  });

  it('sem agendamento (e sem data de fim) na edição: $unset dos campos, em vez de $set undefined (que o Mongoose ignora)', async () => {
    const spy = mockUpdate(storedDoc);
    const promotion = await new PromotionMongooseRepository().update('promo-1', input);

    expect(spy.mock.calls[0][1]).toEqual(expect.objectContaining({
      $unset: { endDate: '', activeDays: '', scheduleStartTime: '', scheduleEndTime: '' },
    }));
    expect(promotion).not.toHaveProperty('activeDays');
    expect(promotion).not.toHaveProperty('scheduleStartTime');
  });

  it('documento antigo com activeDays vazio é lido como sem agendamento', async () => {
    jest.spyOn(PromotionModel, 'findById').mockReturnValue({ lean: jest.fn().mockResolvedValue({ ...storedDoc, activeDays: [] }) } as never);
    const promotion = await new PromotionMongooseRepository().findById('promo-1');
    expect(promotion).not.toHaveProperty('activeDays');
  });
});
