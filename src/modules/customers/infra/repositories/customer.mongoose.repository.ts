import { randomUUID } from 'crypto';

import { ICustomer } from '../../domain/entities/customer.entity';
import { CustomerProfileUpsert, ICustomerRepository } from '../../domain/repositories/customer.repository.interface';
import { PaymentMethod } from '../../../orders/domain/entities/order.entity';
import { CustomerModel } from '../models/customer.mongoose.model';

interface CustomerLeanDocument {
  _id: string;
  name: string;
  email: string;
  photoUrl?: string;
  phone?: string;
  document?: string;
  termsAcceptedAt?: Date;
  termsVersionAccepted?: string;
  allowedPaymentMethods?: PaymentMethod[];
  deletedAt?: Date;
  createdByRestaurantId?: string;
  linkedRestaurantIds?: string[];
  // `.lean()` devolve objeto comum; `.toObject()` de um documento recém-criado devolve `Map`.
  linkedRestaurantNames?: Record<string, string> | Map<string, string>;
}

function toEntity(doc: CustomerLeanDocument): ICustomer {
  return {
    id: doc._id,
    name: doc.name,
    email: doc.email,
    photoUrl: doc.photoUrl,
    phone: doc.phone,
    document: doc.document,
    termsAcceptedAt: doc.termsAcceptedAt?.toISOString(),
    termsVersionAccepted: doc.termsVersionAccepted,
    allowedPaymentMethods: doc.allowedPaymentMethods,
    deletedAt: doc.deletedAt?.toISOString(),
    createdByRestaurantId: doc.createdByRestaurantId,
    linkedRestaurantIds: doc.linkedRestaurantIds,
    linkedRestaurantNames: doc.linkedRestaurantNames instanceof Map ? Object.fromEntries(doc.linkedRestaurantNames) : doc.linkedRestaurantNames,
  };
}


export class CustomerMongooseRepository implements ICustomerRepository {
  async findById(id: string): Promise<ICustomer | null> {
    const doc = await CustomerModel.findById(id).lean<CustomerLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findManyByIds(ids: string[]): Promise<ICustomer[]> {
    if (ids.length === 0) return [];
    const docs = await CustomerModel.find({ _id: { $in: ids } }).lean<CustomerLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findByPhone(phone: string): Promise<ICustomer | null> {
    const doc = await CustomerModel.findOne({ phone }).lean<CustomerLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findAllByPhone(phone: string): Promise<ICustomer[]> {
    const docs = await CustomerModel.find({ phone }).lean<CustomerLeanDocument[]>();
    return docs.map(toEntity);
  }

  async removePhoto(id: string): Promise<ICustomer | null> {
    const doc = await CustomerModel.findByIdAndUpdate(id, { $unset: { photoUrl: 1 } }, { new: true }).lean<CustomerLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async upsertProfile(id: string, patch: CustomerProfileUpsert): Promise<ICustomer> {
    const doc = await CustomerModel.findByIdAndUpdate(
      id,
      { $set: patch },
      { new: true, upsert: true },
    ).lean<CustomerLeanDocument>();
    return toEntity(doc as CustomerLeanDocument);
  }

  /** specs/0155-app-totem-autoatendimento REQ-16a — ver `ICustomerRepository.createStandalone`. */
  async createStandalone(name: string, phone?: string, restaurantId?: string): Promise<ICustomer> {
    const id = `totem_${randomUUID()}`;
    const doc = await CustomerModel.create({
      _id: id,
      name,
      email: `${id}@totem.mobbs-delivery.local`,
      phone,
      // specs/0361 REQ-13 — loja em cujo atendimento o avulso nasceu (é dela; outra loja que lance
      // uma venda com o mesmo telefone não passa a ver nem editar o cadastro).
      ...(restaurantId ? { createdByRestaurantId: restaurantId } : {}),
    });
    return toEntity(doc.toObject() as CustomerLeanDocument);
  }

  /** specs/0016-clientes-retaguarda (follow-up) — ver `ICustomerRepository.createByRestaurant`. */
  async createByRestaurant(restaurantId: string, name: string, phone: string): Promise<ICustomer> {
    const existing = await CustomerModel.findOne({ phone }).lean<CustomerLeanDocument>();
    if (existing) {
      // specs/0229 REQ-6 (opção A) — só vincula; nunca troca quem criou o cadastro (antes isso
      // dava a qualquer restaurante o direito de editar um cliente do app só por digitar o telefone).
      if (existing.createdByRestaurantId === restaurantId) return toEntity(existing);
      // specs/0361 REQ-13 — guarda o nome que ESTE restaurante digitou: é o que ele passa a ver.
      const updated = await CustomerModel.findByIdAndUpdate(
        existing._id,
        { $addToSet: { linkedRestaurantIds: restaurantId }, $set: { [`linkedRestaurantNames.${restaurantId}`]: name } },
        { new: true },
      ).lean<CustomerLeanDocument>();
      return toEntity(updated as CustomerLeanDocument);
    }
    const id = `retaguarda_${randomUUID()}`;
    const doc = await CustomerModel.create({
      _id: id,
      name,
      email: `${id}@retaguarda.mobbs-delivery.local`,
      phone,
      createdByRestaurantId: restaurantId,
    });
    return toEntity(doc.toObject() as CustomerLeanDocument);
  }

  async updateContactByRestaurant(id: string, contact: { document?: string | null; email?: string }): Promise<ICustomer | null> {
    const $set: Record<string, string> = {};
    const $unset: Record<string, ''> = {};
    if (contact.document === null) $unset.document = '';
    else if (contact.document !== undefined) $set.document = contact.document;
    if (contact.email !== undefined) $set.email = contact.email;
    if (Object.keys($set).length === 0 && Object.keys($unset).length === 0) return this.findById(id);
    const doc = await CustomerModel.findByIdAndUpdate(
      id,
      { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) },
      { new: true },
    ).lean<CustomerLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async acceptTerms(id: string, version: string, profileOnInsert: CustomerProfileUpsert): Promise<ICustomer> {
    const doc = await CustomerModel.findByIdAndUpdate(
      id,
      {
        $set: { termsAcceptedAt: new Date(), termsVersionAccepted: version },
        // `$setOnInsert` — só entra em vigor se o documento ainda não existir (upsert cria um
        // novo); num update normal (documento já existente), nunca sobrescreve name/email/
        // photoUrl já persistidos.
        $setOnInsert: { name: profileOnInsert.name, email: profileOnInsert.email, photoUrl: profileOnInsert.photoUrl },
      },
      { new: true, upsert: true },
    ).lean<CustomerLeanDocument>();
    return toEntity(doc as CustomerLeanDocument);
  }

  /**
   * specs/0171-meios-pagamento-por-cliente REQ-4 — método dedicado (não reusa `upsertProfile`,
   * que é do fluxo do próprio cliente): nunca cria o documento (`upsert` ausente — a retaguarda só
   * edita um `Customer` que já existe, listado em `customers-summary` por já ter pedido).
   * `null`/array vazio limpa a restrição própria (`$unset`, mesmo motivo de `removePhoto`/
   * `anonymize` — `$set: undefined` o Mongoose ignora silenciosamente).
   */
  async updateAllowedPaymentMethods(id: string, allowedPaymentMethods: PaymentMethod[] | null): Promise<ICustomer | null> {
    const update = allowedPaymentMethods && allowedPaymentMethods.length > 0
      ? { $set: { allowedPaymentMethods } }
      : { $unset: { allowedPaymentMethods: '' } };
    const doc = await CustomerModel.findByIdAndUpdate(id, update, { new: true }).lean<CustomerLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  /** REQ-6 — `$unset` (não `$set: undefined`, que o Mongoose ignora silenciosamente) pra
   * remover `phone`/`document`/`photoUrl` de verdade. */
  async anonymize(id: string): Promise<void> {
    await CustomerModel.findByIdAndUpdate(id, {
      $set: { name: 'Cliente removido', email: `${id}@removido.mobbs-delivery.local`, deletedAt: new Date() },
      $unset: { phone: '', document: '', photoUrl: '', linkedRestaurantNames: '' },
    });
  }
}
