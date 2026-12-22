import { IRestaurantOperator, OperatorRole } from '../../domain/entities/restaurant-operator.entity';
import { IRestaurantOperatorRepository } from '../../domain/repositories/restaurant-operator.repository.interface';
import { RestaurantOperatorModel } from '../models/restaurant-operator.mongoose.model';

interface RestaurantOperatorLeanDocument {
  _id: string;
  restaurantId: string;
  email: string;
  name?: string;
  whatsapp?: string;
  photoUrl?: string;
  role?: OperatorRole;
  hasFullAccess?: boolean;
  isActive: boolean;
  createdAt: Date;
  lastLocation?: { lat: number; lng: number; updatedAt: Date };
  lastAdminActionByEmail?: string;
  lastAdminActionAt?: Date;
  createdByUid?: string;
}

function toEntity(doc: RestaurantOperatorLeanDocument): IRestaurantOperator {
  return {
    id: doc._id,
    restaurantId: doc.restaurantId,
    email: doc.email,
    name: doc.name,
    whatsapp: doc.whatsapp,
    photoUrl: doc.photoUrl,
    // specs/0021-papeis-operador REQ-7 — rede de segurança além da migração de startup
    // (`migrateOperatorRolesToDono`): `.lean()` nunca aplica `default` do schema na leitura, só
    // no `save()`/`create()`, então um documento lido antes da migração rodar (ou num teste que
    // não passa por ela) ainda cai em `dono`, nunca em `undefined`.
    role: doc.role ?? 'dono',
    hasFullAccess: doc.hasFullAccess ?? false,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    lastLocation: doc.lastLocation,
    lastAdminActionByEmail: doc.lastAdminActionByEmail,
    lastAdminActionAt: doc.lastAdminActionAt,
    ...(doc.createdByUid ? { createdByUid: doc.createdByUid } : {}),
  };
}

export class RestaurantOperatorMongooseRepository implements IRestaurantOperatorRepository {
  async findActiveOperatorByEmail(email: string): Promise<IRestaurantOperator | null> {
    // Rede de segurança além do índice único parcial (`restaurant-operator.mongoose.model.ts`):
    // se por algum motivo mais de um vínculo ativo existir pro mesmo e-mail, `.sort()` garante
    // que a resposta é sempre o mesmo (o mais recente), nunca o que o Mongo decidir devolver sem
    // ordenação explícita (não-determinístico, achado real investigando um bug de login).
    const doc = await RestaurantOperatorModel.findOne({ email, isActive: true })
      .sort({ createdAt: -1 })
      .lean<RestaurantOperatorLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findByEmail(email: string): Promise<IRestaurantOperator | null> {
    const doc = await RestaurantOperatorModel.findOne({ email }).lean<RestaurantOperatorLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findActiveByEmailInOtherRestaurant(email: string, restaurantId: string): Promise<IRestaurantOperator | null> {
    const doc = await RestaurantOperatorModel.findOne({ email, isActive: true, restaurantId: { $ne: restaurantId } }).lean<RestaurantOperatorLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async listByRestaurant(restaurantId: string): Promise<IRestaurantOperator[]> {
    const docs = await RestaurantOperatorModel.find({ restaurantId }).lean<RestaurantOperatorLeanDocument[]>();
    return docs.map(toEntity);
  }

  async countActiveByRestaurant(restaurantId: string): Promise<number> {
    return RestaurantOperatorModel.countDocuments({ restaurantId, isActive: true });
  }

  async countActiveByRestaurantAndRole(restaurantId: string, role: OperatorRole): Promise<number> {
    return RestaurantOperatorModel.countDocuments({ restaurantId, role, isActive: true });
  }

  async create(
    restaurantId: string,
    email: string,
    role: OperatorRole,
    name: string,
    whatsapp?: string,
    photoUrl?: string,
    createdByUid?: string,
  ): Promise<IRestaurantOperator> {
    const doc = await RestaurantOperatorModel.create({ restaurantId, email, role, name, whatsapp, photoUrl, ...(createdByUid ? { createdByUid } : {}) });
    return toEntity(doc.toObject());
  }

  async deactivate(id: string): Promise<void> {
    await RestaurantOperatorModel.findByIdAndUpdate(id, { $set: { isActive: false } });
  }

  async findById(id: string): Promise<IRestaurantOperator | null> {
    const doc = await RestaurantOperatorModel.findById(id).lean<RestaurantOperatorLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findManyByIds(ids: string[]): Promise<IRestaurantOperator[]> {
    if (ids.length === 0) return [];
    const docs = await RestaurantOperatorModel.find({ _id: { $in: ids } }).lean<RestaurantOperatorLeanDocument[]>();
    return docs.map(toEntity);
  }

  async listOwnersByRestaurantIds(restaurantIds: string[]): Promise<IRestaurantOperator[]> {
    if (restaurantIds.length === 0) return [];
    const docs = await RestaurantOperatorModel.find({ restaurantId: { $in: restaurantIds }, role: 'dono' }).lean<RestaurantOperatorLeanDocument[]>();
    return docs.map(toEntity);
  }

  async updateRole(id: string, role: OperatorRole): Promise<void> {
    await RestaurantOperatorModel.findByIdAndUpdate(id, {
      $set: { role, ...(role === 'gerente' ? {} : { hasFullAccess: false }) },
    });
  }

  async updateFullAccess(id: string, hasFullAccess: boolean): Promise<void> {
    await RestaurantOperatorModel.findByIdAndUpdate(id, { $set: { hasFullAccess } });
  }

  async updateProfile(id: string, profile: { name: string; whatsapp?: string; photoUrl?: string | null }): Promise<void> {
    const { photoUrl, ...fields } = profile;
    await RestaurantOperatorModel.findByIdAndUpdate(id, {
      $set: { ...fields, ...(typeof photoUrl === 'string' ? { photoUrl } : {}) },
      ...(photoUrl === null ? { $unset: { photoUrl: 1 } } : {}),
    });
  }

  async updateLastLocation(id: string, lat: number, lng: number): Promise<void> {
    await RestaurantOperatorModel.findByIdAndUpdate(id, { $set: { lastLocation: { lat, lng, updatedAt: new Date() } } });
  }

  async recordAdminAction(id: string, adminEmail: string): Promise<void> {
    await RestaurantOperatorModel.findByIdAndUpdate(id, { $set: { lastAdminActionByEmail: adminEmail, lastAdminActionAt: new Date() } });
  }
}
