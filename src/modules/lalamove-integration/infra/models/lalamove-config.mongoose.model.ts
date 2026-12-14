import { Schema, model } from 'mongoose';

// specs/0307-integracao-lalamove — um documento por restaurante, mesmo padrão de `uberDeliveryConfig`.
// `apiSecretEncrypted` guarda o secret cifrado (`encryptField`, specs/0112), nunca em claro.
const lalamoveConfigSchema = new Schema(
  {
    restaurantId: { type: String, required: true, unique: true },
    apiKey: { type: String, required: true, index: true },
    apiSecretEncrypted: { type: String, required: true },
    environment: { type: String, enum: ['sandbox', 'production'], required: true },
    pickup: {
      type: new Schema({ address: { type: String, required: true }, lat: { type: Number, required: true }, lng: { type: Number, required: true } }, { _id: false }),
      required: true,
    },
    serviceType: { type: String, required: true },
    city: { type: String, default: '' },
    cityServed: { type: Boolean, default: false },
    webhookRegistered: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export const LalamoveConfigModel = model('LalamoveConfig', lalamoveConfigSchema, 'lalamoveConfig');
