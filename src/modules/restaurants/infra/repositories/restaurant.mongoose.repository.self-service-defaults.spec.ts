import { RestaurantModel } from '../models/restaurant.mongoose.model';
import { RestaurantMongooseRepository } from './restaurant.mongoose.repository';

describe('RestaurantMongooseRepository — padrão do self-service (specs/0379 T070)', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFindById(doc: Record<string, unknown>) {
    jest.spyOn(RestaurantModel, 'findById').mockReturnValue({ lean: () => Promise.resolve({ _id: 'r-1', name: 'Loja', slug: 's', isActive: true, businessHours: [], ...doc }) } as never);
  }

  it('loja nova nasce com "Pesa e paga no caixa" e "Balança ligada no computador do caixa"', () => {
    const doc = new RestaurantModel({});
    expect(doc.get('selfServicePaymentFlow')).toBe('counter');
    expect(doc.get('scaleType')).toBe('connected');
  });

  it('loja antiga sem os campos é lida com os mesmos padrões', async () => {
    mockFindById({});
    const restaurant = await new RestaurantMongooseRepository().findById('r-1');
    expect(restaurant?.selfServicePaymentFlow).toBe('counter');
    expect(restaurant?.scaleType).toBe('connected');
  });

  it('valor gravado é preservado', async () => {
    mockFindById({ selfServicePaymentFlow: 'table', scaleType: 'label' });
    const restaurant = await new RestaurantMongooseRepository().findById('r-1');
    expect(restaurant?.selfServicePaymentFlow).toBe('table');
    expect(restaurant?.scaleType).toBe('label');
  });
});
