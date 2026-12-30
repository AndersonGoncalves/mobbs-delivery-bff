import { Schema, model } from 'mongoose';

/**
 * specs/0379 REQ-29 — trava de uma comanda numerada aberta: `_id` = `<restaurantId>:<número>`, então o próprio `_id`
 * garante um só pedido aberto por número, mesmo com dois lançamentos ao mesmo tempo (mesmo papel de
 * `RestaurantTable.activeOrderId` para as mesas). Fechar/cancelar apaga a trava; trava velha (pedido já fechado por
 * outro caminho) é trocada na próxima abertura.
 */
const comandaLockSchema = new Schema(
  {
    _id: { type: String, required: true },
    restaurantId: { type: String, required: true },
    number: { type: Number, required: true },
    orderId: { type: String, required: true },
  },
  { _id: false, timestamps: true },
);

comandaLockSchema.index({ restaurantId: 1 });

export const ComandaLockModel = model('ComandaLock', comandaLockSchema, 'comandalock');
