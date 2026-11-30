import { IUberDeliveryConfig } from '../entities/uber-delivery-config.entity';

export interface SaveUberDeliveryConfigInput {
  customerId: string;
  clientId: string;
  clientSecret: string;
  originZipCode: string;
}

export interface IUberDeliveryConfigRepository {
  findByRestaurantId(restaurantId: string): Promise<IUberDeliveryConfig | null>;

  /** specs/0121 T014 — todas as lojas ligadas à MESMA conta da Uber (`customer_id`): um dono com
   * duas lojas numa conta só tem um webhook cadastrado na Uber, que aponta pra uma loja. */
  findAllByCustomerId(customerId: string): Promise<IUberDeliveryConfig[]>;

  /** REQ-1 — cria ou atualiza a config inteira; preserva `webhookToken` já existente (gera um
   * novo só na primeira vez, mesmo padrão de `IFiscalConfigRepository.upsert`). */
  upsert(restaurantId: string, input: SaveUberDeliveryConfigInput): Promise<IUberDeliveryConfig>;

  delete(restaurantId: string): Promise<void>;
}
