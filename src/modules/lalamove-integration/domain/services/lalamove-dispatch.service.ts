import type { IOrder } from '../../../orders/domain/entities/order.entity';
import type { IOrderRepository } from '../../../orders/domain/repositories/order.repository.interface';
import type { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import type { ICustomerRepository } from '../../../customers/domain/repositories/customer.repository.interface';
import { normalizePhoneNumber } from '../../../../shared/utils/normalize-phone-number';
import type { IGeocodingService } from '../../infra/geocoding.service';
import { LalamoveApiError, LalamoveClient, LalamoveCredentials, LalamoveQuotation } from '../../infra/lalamove-client';
import type { ILalamoveConfig } from '../entities/lalamove-config.entity';

/** Cotação como a retaguarda mostra no modal (REQ-2). */
export interface LalamoveQuoteView {
  quotationId: string;
  expiresAt: string;
  total: string;
  currency: string;
  distance?: string;
  serviceType: string;
}

/** specs/0307 REQ-3 — a cotação venceu: o controller devolve 409 com esta cotação nova. */
export class LalamoveQuotationExpiredError extends Error {
  constructor(readonly newQuote: LalamoveQuoteView) {
    super('A cotação da Lalamove venceu');
    this.name = 'LalamoveQuotationExpiredError';
  }
}

/** specs/0307 REQ-11 — endereço que nem o Google nem a Lalamove conseguem localizar. */
export class LalamoveAddressNotFoundError extends Error {
  constructor(readonly which: 'coleta' | 'entrega') {
    super(which === 'coleta' ? 'Não foi possível localizar o endereço de coleta' : 'Não foi possível localizar o endereço de entrega do pedido');
    this.name = 'LalamoveAddressNotFoundError';
  }
}

interface CachedQuotation {
  orderId: string;
  restaurantId: string;
  expiresAtMs: number;
  senderStopId: string;
  recipientStopId: string;
  view: LalamoveQuoteView;
}

/** Fallback quando o restaurante/cliente não tem telefone: a Lalamove recusa e vira mensagem clara. */
const UNKNOWN_PHONE_FALLBACK = '0000000000';

function toE164(phone: string): string {
  return `+${normalizePhoneNumber(phone)}`;
}

function credentialsOf(config: ILalamoveConfig): LalamoveCredentials {
  return { apiKey: config.apiKey, apiSecret: config.apiSecret };
}

/**
 * specs/0307-integracao-lalamove REQ-2/REQ-3/REQ-4/REQ-9 — orquestra cotação, despacho e
 * cancelamento. Diferente da Uber (cota e cria numa chamada só), aqui são duas etapas: a Lalamove
 * cobra da carteira pré-paga e o operador precisa ver o preço antes (plan.md, "Riscos"). As
 * cotações ficam num cache em memória por `quotationId` (valem 5 minutos na Lalamove); cotação
 * desconhecida ou vencida no despacho vira uma cotação nova para o operador confirmar de novo.
 */
export class LalamoveDispatchService {
  private readonly quotations = new Map<string, CachedQuotation>();

  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly customerRepository: ICustomerRepository,
    private readonly geocodingService: IGeocodingService,
    private readonly client: LalamoveClient,
    private readonly now: () => number = Date.now,
  ) {}

  async quote(order: IOrder, config: ILalamoveConfig): Promise<LalamoveQuoteView> {
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    const cityState = [restaurant?.address?.city, restaurant?.address?.state].filter(Boolean).join(' - ');
    const dropoffAddress = [order.deliveryAddress, cityState].filter(Boolean).join(', ');
    const dropoff = await this.geocodingService.geocode(dropoffAddress);
    if (!dropoff) throw new LalamoveAddressNotFoundError('entrega');

    const quotation = await this.client.createQuotation(credentialsOf(config), {
      serviceType: config.serviceType,
      stops: [
        { coordinates: { lat: String(config.pickup.lat), lng: String(config.pickup.lng) }, address: config.pickup.address },
        { coordinates: { lat: String(dropoff.lat), lng: String(dropoff.lng) }, address: order.deliveryAddress || dropoffAddress },
      ],
    });
    return this.remember(order, quotation);
  }

  private remember(order: IOrder, quotation: LalamoveQuotation): LalamoveQuoteView {
    this.pruneExpired();
    const view: LalamoveQuoteView = {
      quotationId: quotation.quotationId,
      expiresAt: quotation.expiresAt,
      total: quotation.priceBreakdown.total,
      currency: quotation.priceBreakdown.currency,
      distance: quotation.distance ? `${quotation.distance.value} ${quotation.distance.unit}` : undefined,
      serviceType: quotation.serviceType,
    };
    const expiresAtMs = Date.parse(quotation.expiresAt);
    this.quotations.set(quotation.quotationId, {
      orderId: order.id,
      restaurantId: order.restaurantId,
      // Sem `expiresAt` legível, assume os 5 minutos da doc.
      expiresAtMs: Number.isNaN(expiresAtMs) ? this.now() + 5 * 60 * 1000 : expiresAtMs,
      senderStopId: quotation.stops[0]?.stopId ?? '',
      recipientStopId: quotation.stops[1]?.stopId ?? '',
      view,
    });
    return view;
  }

  private pruneExpired(): void {
    const now = this.now();
    for (const [id, cached] of this.quotations) if (cached.expiresAtMs <= now) this.quotations.delete(id);
  }

  /** REQ-2/REQ-3 — cria o pedido na Lalamove com a cotação que o operador viu. */
  async dispatch(order: IOrder, config: ILalamoveConfig, quotationId: string): Promise<IOrder> {
    const cached = this.quotations.get(quotationId);
    if (!cached || cached.orderId !== order.id || cached.restaurantId !== order.restaurantId || cached.expiresAtMs <= this.now()) {
      this.quotations.delete(quotationId);
      throw new LalamoveQuotationExpiredError(await this.quote(order, config));
    }

    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    const customer = await this.customerRepository.findById(order.customerId);

    let placed;
    try {
      placed = await this.client.placeOrder(credentialsOf(config), {
        quotationId,
        sender: { stopId: cached.senderStopId, name: restaurant?.name ?? 'Restaurante', phone: toE164(restaurant?.phone || UNKNOWN_PHONE_FALLBACK) },
        recipient: {
          stopId: cached.recipientStopId,
          name: customer?.name ?? 'Cliente',
          phone: toE164(customer?.phone || UNKNOWN_PHONE_FALLBACK),
          remarks: `Pedido #${order.orderNumber}`,
        },
        metadata: { mobbsOrderId: order.id, restaurantId: order.restaurantId },
      });
    } catch (error) {
      // A Lalamove também pode dizer que a cotação venceu antes do nosso relógio.
      if (error instanceof LalamoveApiError && error.errorId === 'ERR_INVALID_QUOTATION_ID') {
        this.quotations.delete(quotationId);
        throw new LalamoveQuotationExpiredError(await this.quote(order, config));
      }
      throw error;
    }
    this.quotations.delete(quotationId);

    return this.orderRepository.updateLalamoveDelivery(order.id, {
      status: 'solicitado',
      orderId: placed.orderId,
      quotationId,
      serviceType: cached.view.serviceType,
      priceTotal: placed.priceBreakdown?.total ?? cached.view.total,
      currency: placed.priceBreakdown?.currency ?? cached.view.currency,
      distance: cached.view.distance,
      shareLink: placed.shareLink,
      ...(placed.driverId ? { driverId: placed.driverId } : {}),
      lastEventAt: new Date(this.now()).toISOString(),
    });
  }

  /** REQ-9 — cancela na Lalamove e libera o pedido. A recusa (409) sobe para o controller (REQ-10). */
  async cancel(order: IOrder, config: ILalamoveConfig): Promise<IOrder> {
    const delivery = order.lalamoveDelivery;
    if (!delivery) throw new Error('Pedido sem entrega Lalamove');
    await this.client.cancelOrder(credentialsOf(config), delivery.orderId);
    return this.orderRepository.updateLalamoveDelivery(order.id, {
      ...delivery,
      status: 'cancelado',
      cancelReason: 'Cancelada pelo restaurante',
      lastEventAt: new Date(this.now()).toISOString(),
    });
  }
}
