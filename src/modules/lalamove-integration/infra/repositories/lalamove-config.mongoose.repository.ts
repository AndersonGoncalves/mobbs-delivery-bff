import { decryptField, encryptField } from '../../../../shared/crypto/field-encryption';
import type { ILalamoveConfig } from '../../domain/entities/lalamove-config.entity';
import type { ILalamoveConfigRepository, SaveLalamoveConfigInput } from '../../domain/repositories/lalamove-config.repository.interface';
import type { LalamoveEnvironment } from '../lalamove-client';
import { LalamoveConfigModel } from '../models/lalamove-config.mongoose.model';

interface LalamoveConfigLeanDocument {
  restaurantId: string;
  apiKey: string;
  apiSecretEncrypted: string;
  environment: LalamoveEnvironment;
  pickup: { address: string; lat: number; lng: number };
  serviceType: string;
  city?: string;
  cityServed?: boolean;
  webhookRegistered?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toEntity(doc: LalamoveConfigLeanDocument): ILalamoveConfig {
  return {
    restaurantId: doc.restaurantId,
    apiKey: doc.apiKey,
    apiSecret: decryptField(doc.apiSecretEncrypted),
    environment: doc.environment,
    pickup: { address: doc.pickup.address, lat: doc.pickup.lat, lng: doc.pickup.lng },
    serviceType: doc.serviceType,
    city: doc.city ?? '',
    cityServed: doc.cityServed ?? false,
    webhookRegistered: doc.webhookRegistered ?? false,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** specs/0307 REQ-13 — o secret entra cifrado no banco e só sai decifrado para uso interno. */
export class LalamoveConfigMongooseRepository implements ILalamoveConfigRepository {
  async findByRestaurantId(restaurantId: string): Promise<ILalamoveConfig | null> {
    const doc = await LalamoveConfigModel.findOne({ restaurantId }).lean<LalamoveConfigLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findAllByApiKey(apiKey: string): Promise<ILalamoveConfig[]> {
    const docs = await LalamoveConfigModel.find({ apiKey }).lean<LalamoveConfigLeanDocument[]>();
    return docs.map(toEntity);
  }

  async upsert(restaurantId: string, input: SaveLalamoveConfigInput): Promise<ILalamoveConfig> {
    const { apiSecret, ...rest } = input;
    const doc = await LalamoveConfigModel.findOneAndUpdate(
      { restaurantId },
      { $set: { ...rest, apiSecretEncrypted: encryptField(apiSecret) } },
      { upsert: true, new: true },
    ).lean<LalamoveConfigLeanDocument>();
    return toEntity(doc as LalamoveConfigLeanDocument);
  }

  async delete(restaurantId: string): Promise<void> {
    await LalamoveConfigModel.deleteOne({ restaurantId });
  }
}
