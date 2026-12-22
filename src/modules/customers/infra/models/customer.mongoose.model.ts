import { Schema, model } from 'mongoose';

// `_id` é o UID do Firebase Auth (nunca gerado aqui, diferente de Restaurant/Order) — mesmo
// documento em todo login futuro com a mesma conta Google.
const customerSchema = new Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    email: { type: String, required: true },
    photoUrl: { type: String },
    phone: { type: String },
    document: { type: String },
    termsAcceptedAt: { type: Date },
    termsVersionAccepted: { type: String },
    // specs/0171-meios-pagamento-por-cliente REQ-1 — ausente/`null` = sem restrição própria.
    // Achado real (follow-up) — sem `default: undefined`, o Mongoose aplica o default implícito
    // `[]` de todo path de array em QUALQUER documento criado via `.create()` (não só quando
    // lido com `.lean()`, que ignora defaults): `CustomerMongooseRepository.createStandalone`/
    // `.createByRestaurant` usam `.create()` + `.toObject()`, então todo cliente criado por
    // totem/iFood/99Food/PDV/"Novo" na retaguarda nascia com `allowedPaymentMethods: []`
    // persistido — nunca ausente de verdade — mesmo sem nenhuma restrição configurada. No
    // checkout, uma lista vazia (não `null`) do lado do cliente zera a interseção com
    // `Restaurant.acceptedPaymentMethods` e o combobox de forma de pagamento fica vazio.
    allowedPaymentMethods: { type: [String], default: undefined },
    deletedAt: { type: Date },
    // (achado real, pedido explícito do usuário) — cliente cadastrado manualmente pela retaguarda
    // (botão "NOVO" em Clientes), sem pedido nenhum ainda — só esse restaurante pode vê-lo na
    // lista (ver `CustomerSummaryMongooseRepository`), nunca outro.
    createdByRestaurantId: { type: String },
    // specs/0229 REQ-6 — restaurantes que só vincularam o cliente (ver `ICustomer.linkedRestaurantIds`).
    // `default: undefined` pelo mesmo motivo de `allowedPaymentMethods` acima.
    linkedRestaurantIds: { type: [String], default: undefined },
    // specs/0361 REQ-13 — nome digitado por cada restaurante só vinculado (ver `ICustomer.linkedRestaurantNames`).
    linkedRestaurantNames: { type: Map, of: String, default: undefined },
  },
  { _id: false, timestamps: true },
);

// Achado de auditoria (31/10/2026) — coleção cresce com o total de clientes de TODOS os
// restaurantes (não por tenant); sem índice, `findByPhone`/`createByRestaurant` (busca por
// `phone`, chamada a cada busca de cliente/cadastro rápido no PDV) era full scan da base inteira
// da plataforma. `sparse: true` — a maioria dos clientes do app não preenche telefone.
customerSchema.index({ phone: 1 }, { sparse: true });
// specs/0229 REQ-6 — lista de Clientes busca os vinculados a um restaurante.
customerSchema.index({ linkedRestaurantIds: 1 }, { sparse: true });

export const CustomerModel = model('Customer', customerSchema, 'customer');
