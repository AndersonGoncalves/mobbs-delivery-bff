import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IFoodSyncStatus, IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { IFoodAuthService } from '../infra/ifood-auth.service';
import { IFoodHttpError } from '../infra/ifood-http-error';
import { IFoodClient, IFoodEvent } from '../infra/ifood-client';
import { IOrderIFoodDispute, OrderStatus } from '../../orders/domain/entities/order.entity';
import { mapIFoodOrderToNewOrderInput } from './ifood-order-mapper';
import { resolveIFoodCredentials } from './ifood-credentials';

/**
 * specs/0090-integracao-ifood REQ-2/REQ-3/REQ-4 — polling de eventos por restaurante com
 * integração ativa, chamado periodicamente (`main.ts`, `setInterval`, mesmo precedente real já
 * em produção pro publicador de automação de Instagram — ver comentário lá). Cada restaurante
 * falha isoladamente (try/catch por item), mesmo raciocínio de
 * `PublishDueInstagramPostsService`: uma credencial inválida ou API fora do ar de UM restaurante
 * nunca impede o polling dos demais.
 *
 * Só reage ao código de evento `"PLC"` (pedido colocado) — outros códigos (confirmação,
 * despacho, etc. feitos do lado do iFood) não geram efeito aqui nesta v1 (plan.md: "fora de
 * escopo" já cobre dispatch/conciliação; eventos de status que não criam pedido novo são só
 * reconhecidos, sem ação adicional).
 */
const PLACED_EVENT_CODE = 'PLC';

/** specs/0235 REQ-5 — eventos de status do iFood → status local (código curto e por extenso). */
const STATUS_EVENT_TARGET: Record<string, OrderStatus> = {
  CFM: 'confirmado',
  CONFIRMED: 'confirmado',
  DSP: 'saiuParaEntrega',
  DISPATCHED: 'saiuParaEntrega',
  CON: 'entregue',
  CONCLUDED: 'entregue',
  CAN: 'cancelado',
  CANCELLED: 'cancelado',
};
/** specs/0235 REQ-2/REQ-4 — negociação (código curto não é documentado de forma consistente). */
const DISPUTE_CODES = new Set(['HSD', 'HANDSHAKE_DISPUTE']);
const SETTLEMENT_CODES = new Set(['HSS', 'HANDSHAKE_SETTLEMENT']);

/** specs/0235 — sincronização de status sem chamar o iFood de volta (`OrdersController.applyMarketplaceStatus`). */
export interface MarketplaceStatusSync {
  applyMarketplaceStatus(orderId: string, target: OrderStatus, reason?: string): Promise<void>;
}

function eventMatches(event: IFoodEvent, codes: ReadonlySet<string>): boolean {
  return codes.has(event.code) || (event.fullCode !== undefined && codes.has(event.fullCode));
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** specs/0235 REQ-2 — lê a negociação do `metadata` do `HANDSHAKE_DISPUTE` (id aparece como `disputeId` ou `id`). */
export function parseIFoodDispute(metadata: Record<string, unknown> | undefined): IOrderIFoodDispute | null {
  const data = metadata ?? {};
  const disputeId = optionalString(data.disputeId) ?? optionalString(data.id);
  if (!disputeId) return null;
  const reasons = Array.isArray(data.acceptCancellationReasons)
    ? data.acceptCancellationReasons
        .map((reason) => (typeof reason === 'string' ? reason : optionalString((reason as Record<string, unknown>)?.code) ?? optionalString((reason as Record<string, unknown>)?.reason)))
        .filter((reason): reason is string => Boolean(reason))
    : [];
  return {
    disputeId,
    action: optionalString(data.action),
    message: optionalString(data.message),
    expiresAt: optionalString(data.expiresAt),
    timeoutAction: optionalString(data.timeoutAction),
    acceptReasons: reasons.length ? reasons : undefined,
    status: 'pending',
  };
}

/**
 * specs/0349 REQ-1/REQ-5 — 403 (no token ou na busca de eventos) = o app BsDelivery não foi autorizado
 * pela loja no Portal do Parceiro. Outras falhas viram `erro` com uma mensagem curta: só o status HTTP,
 * nunca o corpo da resposta (pode trazer o client id) nem tokens.
 */
export function classifyIFoodSyncError(error: unknown): { status: IFoodSyncStatus; message?: string } {
  if (error instanceof IFoodHttpError) {
    if (error.status === 403) return { status: 'sem-permissao' };
    return { status: 'erro', message: `O iFood respondeu ${error.status}.` };
  }
  return { status: 'erro', message: 'Sem resposta do iFood.' };
}

export class IFoodPollingWorker {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly customerRepository: ICustomerRepository,
    private readonly orderRepository: IOrderRepository,
    private readonly authService: IFoodAuthService,
    private readonly ifoodClient: IFoodClient,
    // specs/0235 — opcional só pros testes antigos; em produção sempre injetado (`main.ts`).
    private readonly statusSync?: MarketplaceStatusSync,
  ) {}

  async run(): Promise<void> {
    const restaurants = await this.restaurantRepository.listAll();
    // specs/0236 REQ-4 — credenciais próprias do restaurante ou, sem elas, as do app da plataforma.
    const connected = restaurants.flatMap((restaurant) => {
      const credentials = resolveIFoodCredentials(restaurant);
      return credentials ? [{ restaurant, credentials }] : [];
    });

    for (const { restaurant, credentials } of connected) {
      try {
        await this.pollRestaurant(restaurant.id, restaurant.ifoodMerchantId!, credentials.clientId, credentials.clientSecret);
        await this.recordSyncStatus(restaurant, 'ok');
      } catch (error) {
        console.error(`[ifood-integration] erro inesperado no polling do restaurante ${restaurant.id}:`, error);
        const { status, message } = classifyIFoodSyncError(error);
        await this.recordSyncStatus(restaurant, status, message);
      }
    }
  }

  /** specs/0349 REQ-1 — grava a situação só quando muda; falha ao gravar nunca interrompe o polling. */
  private async recordSyncStatus(restaurant: IRestaurant, status: IFoodSyncStatus, message?: string): Promise<void> {
    if (restaurant.ifoodSyncStatus === status && (restaurant.ifoodSyncError ?? undefined) === message) return;
    try {
      await this.restaurantRepository.updateIFoodSyncStatus(restaurant.id, status, message);
    } catch (error) {
      console.error(`[ifood-integration] não foi possível gravar a situação da conexão do restaurante ${restaurant.id}:`, error);
    }
  }

  private async pollRestaurant(restaurantId: string, merchantId: string, clientId: string, clientSecret: string): Promise<void> {
    const accessToken = await this.authService.getAccessToken(clientId, clientSecret);

    const events = await this.ifoodClient.getEvents(accessToken, merchantId);
    if (events.length === 0) return;

    const acknowledgedIds: string[] = [];
    for (const event of events) {
      try {
        // specs/0090 T015 — o pedido interno tem o mesmo id do pedido no iFood: se ele já existe
        // (evento reentregue antes do acknowledgment, ex. falha de rede no ciclo anterior), só
        // reconhece o evento — nunca cria cliente/pedido duplicado nem fica reprocessando.
        if (event.code === PLACED_EVENT_CODE && !(await this.orderRepository.findById(event.orderId))) {
          const ifoodOrder = await this.ifoodClient.getOrderDetails(accessToken, event.orderId);
          const phone = typeof ifoodOrder.customer.phone === 'string' ? ifoodOrder.customer.phone : ifoodOrder.customer.phone?.number;
          const customer = await this.customerRepository.createStandalone(ifoodOrder.customer.name, phone, restaurantId);
          const input = mapIFoodOrderToNewOrderInput(ifoodOrder, restaurantId, customer.id);
          await this.orderRepository.create(input);
        } else {
          await this.handleFollowUpEvent(event);
        }
        acknowledgedIds.push(event.id);
      } catch (error) {
        console.error(`[ifood-integration] erro inesperado processando evento ${event.id} (pedido ${event.orderId}):`, error);
      }
    }

    // REQ-4 — confirma só os eventos que terminaram de processar (com sucesso OU erro já
    // tratado/logado acima); nunca reconhece um evento que ainda nem tentou processar.
    await this.ifoodClient.acknowledgeEvents(accessToken, acknowledgedIds);
  }

  /** specs/0235 REQ-2/REQ-4/REQ-5/REQ-6 — eventos depois do "pedido novo". Pedido inexistente aqui
   * (ex.: criado antes da integração): só reconhecido. */
  private async handleFollowUpEvent(event: IFoodEvent): Promise<void> {
    if (eventMatches(event, DISPUTE_CODES)) {
      const order = await this.orderRepository.findById(event.orderId);
      const dispute = parseIFoodDispute(event.metadata);
      if (!order || !dispute) return;
      await this.orderRepository.updateIFoodDispute(order.id, dispute);
      return;
    }
    if (eventMatches(event, SETTLEMENT_CODES)) {
      const order = await this.orderRepository.findById(event.orderId);
      if (!order?.ifoodDispute) return;
      await this.orderRepository.updateIFoodDispute(order.id, { ...order.ifoodDispute, status: 'settled' });
      return;
    }
    const target = STATUS_EVENT_TARGET[event.code] ?? (event.fullCode ? STATUS_EVENT_TARGET[event.fullCode] : undefined);
    if (target && this.statusSync) {
      await this.statusSync.applyMarketplaceStatus(event.orderId, target, target === 'cancelado' ? 'Cancelado no iFood' : undefined);
    }
  }
}
