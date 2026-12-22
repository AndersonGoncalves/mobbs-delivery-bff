import { IRestaurantOperator, OperatorRole } from '../entities/restaurant-operator.entity';

export interface IRestaurantOperatorRepository {
  /**
   * Resolve qual restaurante o operador loga na retaguarda, a partir só do e-mail (nunca de um
   * parâmetro de rota — plan.md de specs/0010). **Gap conhecido**: docs/architecture/data-model.md
   * permite um e-mail ser operador de mais de um restaurante (cada vínculo é um registro), mas o
   * fluxo de login desta v1 não desambigua isso — retorna o primeiro vínculo ativo encontrado.
   * Cenário multi-restaurante por operador fica pra quando houver demanda real.
   */
  findActiveOperatorByEmail(email: string): Promise<IRestaurantOperator | null>;
  /** specs/0038-autocadastro-restaurante REQ-4 — checagem de unicidade do e-mail no cadastro,
   * diferente de `findActiveOperatorByEmail`: olha **todo** vínculo (ativo ou não), pra não
   * permitir reabrir cadastro reativando um e-mail já usado num restaurante diferente. */
  findByEmail(email: string): Promise<IRestaurantOperator | null>;
  /** specs/0095-isolamento-cadastro-operadores REQ-1/REQ-2 — vínculo ATIVO do e-mail em outro
   * restaurante (inativos não contam, diferente de `findByEmail`). */
  findActiveByEmailInOtherRestaurant(email: string, restaurantId: string): Promise<IRestaurantOperator | null>;
  listByRestaurant(restaurantId: string): Promise<IRestaurantOperator[]>;
  countActiveByRestaurant(restaurantId: string): Promise<number>;
  /**
   * specs/0021-papeis-operador REQ-9 — usado pelo endpoint de troca de papel pra saber se `id`
   * é o único `dono` ativo do restaurante antes de aceitar rebaixá-lo.
   */
  countActiveByRestaurantAndRole(restaurantId: string, role: OperatorRole): Promise<number>;
  create(
    restaurantId: string,
    email: string,
    role: OperatorRole,
    name: string,
    whatsapp?: string,
    photoUrl?: string,
    /** specs/0361 REQ-1 — só o cadastro de loja informa: a conta que criou a loja. */
    createdByUid?: string,
  ): Promise<IRestaurantOperator>;
  deactivate(id: string): Promise<void>;
  findById(id: string): Promise<IRestaurantOperator | null>;
  /** Achado de performance da auditoria pré-produção (31/10/2026) — mesmo papel de
   * `IPaymentRepository.findManyByOrderIds`: uma única consulta `$in`, pra quem chama nunca
   * cair num loop de `findById` por id único (ex.: `OrdersController.attachCustomers`,
   * resolução de motoboy no quadro de pedidos ativos). `[]` devolve `[]` sem consultar o banco. */
  findManyByIds(ids: string[]): Promise<IRestaurantOperator[]>;
  /** specs/0361 REQ-9 — donos (ativos ou não) destas lojas, numa consulta só; `[]` devolve `[]`. */
  listOwnersByRestaurantIds(restaurantIds: string[]): Promise<IRestaurantOperator[]>;
  /** specs/0021-papeis-operador REQ-8 — troca o papel de um operador já cadastrado. */
  updateRole(id: string, role: OperatorRole): Promise<void>;
  updateFullAccess(id: string, hasFullAccess: boolean): Promise<void>;
  /** (ajuste, pedido explícito do usuário) — edita nome/WhatsApp/foto; nunca o e-mail. */
  updateProfile(id: string, profile: { name: string; whatsapp?: string; photoUrl?: string | null }): Promise<void>;
  /** specs/0198-rastreamento-motoboy-tempo-real REQ-2 — sobrescreve `lastLocation` (sem
   * histórico); `updatedAt` é sempre o momento do `update`, nunca aceito de fora. */
  updateLastLocation(id: string, lat: number, lng: number): Promise<void>;
  /** Pedido explícito do usuário (18/11/2026) — chamado pela tela de suporte da plataforma logo
   * depois de criar/editar/remover um operador por lá, pra registrar quem mexeu. */
  recordAdminAction(id: string, adminEmail: string): Promise<void>;
}
