/**
 * specs/0309 T018 — preenche nas comissões antigas de revendedor os campos novos da 0309: `rule`, `rateBps`,
 * `baseCents` e `referenceMonth`.
 *
 * Opcional: enquanto não rodar, o BFF já deriva esses campos do `obligationKind` na leitura. Nunca recalcula valores
 * (REQ-17): mensal → `venda_mensal` 100%, anual → `venda_anual` 3333 (1/3), `baseCents` = `obligationAmountCents`,
 * `referenceMonth` copiado da fatura. Nenhum vínculo de suporte é criado (todos começam com suporte da plataforma).
 * Idempotente: só toca comissão sem `rule`.
 *
 * Por padrão só mostra o que faria (simulação). Com `APPLY = true`, grava.
 *
 * Uso (dentro do container do mongo):
 *   mongosh "<url do banco>" scripts/backfill-reseller-commission-rules.mongosh.js                 # simulação
 *   mongosh "<url do banco>" --eval "var APPLY = true" scripts/backfill-reseller-commission-rules.mongosh.js
 */
/* global db, print */
const apply = typeof APPLY !== 'undefined' && APPLY === true;
const commissions = db.getCollection('reseller_commissions');
const obligations = db.getCollection('subscriptionObligation');

const ANNUAL = ['annual-initial', 'annual-renewal'];
let total = 0;
let updated = 0;
commissions.find({ rule: { $exists: false } }).forEach((commission) => {
  total += 1;
  const annual = ANNUAL.includes(commission.obligationKind);
  const obligation = obligations.findOne({ _id: commission.subscriptionObligationId }, { referenceMonth: 1 });
  const set = {
    rule: annual ? 'venda_anual' : 'venda_mensal',
    rateBps: annual ? 3333 : 10000,
    baseCents: commission.obligationAmountCents,
  };
  if (obligation && obligation.referenceMonth) set.referenceMonth = obligation.referenceMonth;
  print(`${commission._id} · ${commission.obligationKind} · ${set.rule} · base ${set.baseCents} · ${set.referenceMonth || '-'}`);
  if (apply) {
    const result = commissions.updateOne({ _id: commission._id, rule: { $exists: false } }, { $set: set });
    updated += result.modifiedCount;
  }
});

print(`\nComissões sem regra: ${total}`);
print(apply ? `Atualizadas: ${updated}` : 'SIMULAÇÃO — nada gravado. Para gravar: --eval "var APPLY = true".');
