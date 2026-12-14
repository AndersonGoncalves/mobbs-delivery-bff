import { randomBytes } from 'crypto';

import { LalamoveConfigModel } from '../models/lalamove-config.mongoose.model';
import { LalamoveConfigMongooseRepository } from './lalamove-config.mongoose.repository';

describe('LalamoveConfigMongooseRepository (specs/0307 REQ-13)', () => {
  const previousKey = process.env.PIX_KEY_ENCRYPTION_KEY;
  beforeAll(() => { process.env.PIX_KEY_ENCRYPTION_KEY = randomBytes(32).toString('base64'); });
  afterAll(() => { process.env.PIX_KEY_ENCRYPTION_KEY = previousKey; });
  afterEach(() => jest.restoreAllMocks());

  it('AC-12: grava o secret cifrado (nunca em claro) e devolve decifrado para uso interno', async () => {
    let stored: Record<string, unknown> = {};
    const query = LalamoveConfigModel.findOneAndUpdate({}, {});
    jest.spyOn(query, 'lean').mockImplementation(() => Promise.resolve({ restaurantId: 'r-1', ...stored, createdAt: new Date(), updatedAt: new Date() }) as never);
    jest.spyOn(LalamoveConfigModel, 'findOneAndUpdate').mockImplementation(((_filter: unknown, update: { $set: Record<string, unknown> }) => {
      stored = update.$set;
      return query;
    }) as never);

    const saved = await new LalamoveConfigMongooseRepository().upsert('r-1', {
      apiKey: 'pk_test_1', apiSecret: 'sk_test_SEGREDO', environment: 'sandbox',
      pickup: { address: 'Rua X', lat: 1, lng: 2 }, serviceType: 'LALAGO', city: 'São Paulo', cityServed: true, webhookRegistered: true,
    });

    expect(stored.apiSecret).toBeUndefined();
    expect(String(stored.apiSecretEncrypted)).not.toContain('SEGREDO');
    expect(saved.apiSecret).toBe('sk_test_SEGREDO');
  });

  it('findAllByApiKey busca as lojas da mesma conta', async () => {
    const query = LalamoveConfigModel.find({});
    jest.spyOn(query, 'lean').mockResolvedValue([] as never);
    const find = jest.spyOn(LalamoveConfigModel, 'find').mockReturnValue(query as never);
    await new LalamoveConfigMongooseRepository().findAllByApiKey('pk_test_1');
    expect(find).toHaveBeenCalledWith({ apiKey: 'pk_test_1' });
  });
});
