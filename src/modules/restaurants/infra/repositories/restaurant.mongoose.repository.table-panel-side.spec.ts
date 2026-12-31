import { RestaurantModel } from '../models/restaurant.mongoose.model';
import { RestaurantMongooseRepository } from './restaurant.mongoose.repository';

describe('RestaurantMongooseRepository — lado do painel do Atendimento de mesas (specs/0392 REQ-12)', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFindById(doc: Record<string, unknown>) {
    jest.spyOn(RestaurantModel, 'findById').mockReturnValue({ lean: () => Promise.resolve({ _id: 'r-1', name: 'Loja', slug: 's', isActive: true, businessHours: [], ...doc }) } as never);
  }

  it('AC-9: loja sem o campo vem com o painel à direita (padrão)', async () => {
    mockFindById({});
    expect((await new RestaurantMongooseRepository().findById('r-1'))?.tableServicePanelSide).toBe('right');
  });

  it('AC-9: loja que escolheu a esquerda lê "left"', async () => {
    mockFindById({ tableServicePanelSide: 'left' });
    expect((await new RestaurantMongooseRepository().findById('r-1'))?.tableServicePanelSide).toBe('left');
  });

  it('modelo novo nasce com "right" e recusa valor fora da lista', () => {
    expect(new RestaurantModel({}).get('tableServicePanelSide')).toBe('right');
    expect(new RestaurantModel({ tableServicePanelSide: 'meio' }).validateSync()?.errors.tableServicePanelSide).toBeDefined();
  });
});
