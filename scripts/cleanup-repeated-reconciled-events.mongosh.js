/**
 * specs/0255 REQ-2 — limpeza única dos eventos "reconciled" repetidos de `subscriptionEvent`.
 *
 * Até a specs/0255 REQ-1, a reconciliação gravava um "reconciled" a cada 5 min por fatura em aberto, mesmo sem mudança
 * (288 por dia). Este script mantém, por fatura, só o primeiro "reconciled" de cada mudança de status/valor devolvido
 * (em ordem de data) e apaga os repetidos. Os outros tipos de evento não são tocados.
 *
 * Por padrão só conta (simulação). Com `APPLY = true`, copia os apagados para `subscriptionEvent_reconciledBackup`
 * (dá para conferir/restaurar e depois apagar a coleção) e apaga.
 *
 * Uso (dentro do container do mongo):
 *   mongosh "<url do banco>" scripts/cleanup-repeated-reconciled-events.mongosh.js                 # simulação
 *   mongosh "<url do banco>" --eval "var APPLY = true" scripts/cleanup-repeated-reconciled-events.mongosh.js
 */
/* global db, print */
const apply = typeof APPLY !== 'undefined' && APPLY === true;
const events = db.getCollection('subscriptionEvent');
const backup = db.getCollection('subscriptionEvent_reconciledBackup');

const keyOf = (payload) => `${payload?.status ?? ''}|${payload?.refundedValue ?? 0}`;

let total = 0;
let repeated = 0;
let lastObligation = null;
let lastKey = null;
let batch = [];

function flush() {
  if (!apply || batch.length === 0) return;
  const docs = events.find({ _id: { $in: batch } }).toArray();
  if (docs.length > 0) backup.insertMany(docs, { ordered: false });
  events.deleteMany({ _id: { $in: batch } });
  batch = [];
}

const cursor = events.find({ type: 'reconciled' }, { obligationId: 1, payload: 1, createdAt: 1 }).sort({ obligationId: 1, createdAt: 1, _id: 1 });
while (cursor.hasNext()) {
  const event = cursor.next();
  total += 1;
  const key = keyOf(event.payload);
  if (event.obligationId === lastObligation && key === lastKey) {
    repeated += 1;
    batch.push(event._id);
    if (batch.length >= 1000) flush();
  } else {
    lastObligation = event.obligationId;
    lastKey = key;
  }
}
flush();

print(`${apply ? 'APLICADO' : 'SIMULAÇÃO'} — "reconciled": ${total}, repetidos ${apply ? 'apagados' : 'a apagar'}: ${repeated}, ficam: ${total - repeated}`);
if (apply && repeated > 0) print('Cópia dos apagados em subscriptionEvent_reconciledBackup.');
