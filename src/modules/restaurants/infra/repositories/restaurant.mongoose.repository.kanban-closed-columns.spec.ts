import { RestaurantModel } from '../models/restaurant.mongoose.model';
import { RestaurantMongooseRepository } from './restaurant.mongoose.repository';

describe('RestaurantMongooseRepository — colunas Entregue/Cancelado do quadro (specs/0372)', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFindById(doc: Record<string, unknown>) {
    jest.spyOn(RestaurantModel, 'findById').mockReturnValue({ lean: () => Promise.resolve({ _id: 'r-1', name: 'Loja', slug: 's', isActive: true, businessHours: [], ...doc }) } as never);
  }

  it('AC-1: loja sem o campo vem com kanbanShowClosedColumns desligado', async () => {
    mockFindById({});
    expect((await new RestaurantMongooseRepository().findById('r-1'))?.kanbanShowClosedColumns).toBe(false);
  });

  it('valor gravado é preservado', async () => {
    mockFindById({ kanbanShowClosedColumns: true });
    expect((await new RestaurantMongooseRepository().findById('r-1'))?.kanbanShowClosedColumns).toBe(true);
  });
});
