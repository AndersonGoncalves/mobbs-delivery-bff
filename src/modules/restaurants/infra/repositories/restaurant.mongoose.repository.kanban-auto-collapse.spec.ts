import { RestaurantModel } from '../models/restaurant.mongoose.model';
import { RestaurantMongooseRepository } from './restaurant.mongoose.repository';

describe('RestaurantMongooseRepository — coluna "Aguardando confirmação" automática (specs/0373 REQ-23)', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFindById(doc: Record<string, unknown>) {
    jest.spyOn(RestaurantModel, 'findById').mockReturnValue({ lean: () => Promise.resolve({ _id: 'r-1', name: 'Loja', slug: 's', isActive: true, businessHours: [], ...doc }) } as never);
  }

  it('AC-23: loja sem o campo vem com kanbanAutoCollapseAwaiting ligado (padrão)', async () => {
    mockFindById({});
    expect((await new RestaurantMongooseRepository().findById('r-1'))?.kanbanAutoCollapseAwaiting).toBe(true);
  });

  it('valor desligado gravado é preservado', async () => {
    mockFindById({ kanbanAutoCollapseAwaiting: false });
    expect((await new RestaurantMongooseRepository().findById('r-1'))?.kanbanAutoCollapseAwaiting).toBe(false);
  });

  it('modelo novo nasce com o campo ligado', () => {
    expect(new RestaurantModel({}).get('kanbanAutoCollapseAwaiting')).toBe(true);
  });
});
