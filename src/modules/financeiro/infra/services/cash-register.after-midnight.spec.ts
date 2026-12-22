import { ConflictError } from 'restify-errors';

import { IOrder, IPayment } from '../../../orders/domain/entities/order.entity';
import { IOrderRepository } from '../../../orders/domain/repositories/order.repository.interface';
import { IPaymentRepository } from '../../../orders/domain/repositories/payment.repository.interface';
import { ConfirmOnlinePaymentService } from '../../../orders/domain/services/confirm-online-payment.service';
import { IWhatsAppNotificationService } from '../../../notifications/domain/services/i-whatsapp-notification.service';
import { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import { ICashMovementEntry, ICashRegisterSession } from '../../domain/entities/cash-register.entity';
import { cashRegisterDate } from '../../domain/cash-register-date';
import { ICashRegisterRepository, NewCashMovementInput } from '../../domain/repositories/cash-register.repository.interface';
import { CashRegisterService } from './cash-register.service';

/**
 * specs/0249 S51 — venda depois da meia-noite com o caixa de ontem ainda aberto. O QA viu "a venda tenta abrir o caixa
 * do dia e esbarra no anterior; o erro vai só para o log" (antes do QA B17, 04/12/2026: `addAutomaticEntry` só procurava
 * o caixa de HOJE e chamava `open()`, que recusava por causa do pendente). Aqui o repositório em memória reproduz a
 * trava real de `CashRegisterMongooseRepository.open()` (ConflictError com um caixa aberto de qualquer data) e o relógio
 * fica em 00:30 de São Paulo: cada caminho de venda (app, PDV, mesa, totem), em dinheiro e em outra forma, deve lançar
 * no caixa de ontem, sem tentar abrir outro e sem erro no log.
 */

const YESTERDAY = '2026-12-04';
// 00:30 de 05/12/2026 em São Paulo (UTC−3).
const AFTER_MIDNIGHT = new Date('2026-12-05T03:30:00.000Z');
const ALL_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

class InMemoryCashRegisterRepository {
  sessions: ICashRegisterSession[] = [];
  movements: ICashMovementEntry[] = [];
  openCalls = 0;

  async findOpenSessionByRestaurant(restaurantId: string) {
    return this.sessions.find((s) => s.restaurantId === restaurantId && s.status === 'aberto' && s.businessDate === cashRegisterDate()) ?? null;
  }
  async findSessionByDate(restaurantId: string, date: string) {
    return this.sessions.find((s) => s.restaurantId === restaurantId && s.businessDate === date) ?? null;
  }
  async findPendingSessions(restaurantId: string) {
    return this.sessions.filter((s) => s.restaurantId === restaurantId && s.status === 'aberto');
  }
  async findClosedSessionsForDate(restaurantId: string, date: string) {
    return this.sessions.filter((s) => s.restaurantId === restaurantId && s.status === 'fechado' && s.businessDate === date);
  }
  async findById(id: string) {
    return this.sessions.find((s) => s.id === id) ?? null;
  }
  // Mesma trava do repositório Mongo: nunca dois caixas abertos ao mesmo tempo.
  async open(restaurantId: string, openingBalance: number, openedBy?: string, openedAutomatically?: boolean, now: Date = new Date()) {
    this.openCalls += 1;
    const stuck = (await this.findPendingSessions(restaurantId))[0];
    if (stuck) throw new ConflictError(`Existe um caixa aberto (id ${stuck.id}) desde ${stuck.businessDate} — feche-o antes de abrir um novo.`);
    const session: ICashRegisterSession = {
      id: `cr-${this.sessions.length + 1}`, restaurantId, businessDate: cashRegisterDate(now), openedAt: now.toISOString(),
      openingBalance, status: 'aberto', openedBy, openedAutomatically,
    };
    this.sessions.push(session);
    return session;
  }
  async addMovement(sessionId: string, input: NewCashMovementInput) {
    const movement = { id: `mv-${this.movements.length + 1}`, cashRegisterSessionId: sessionId, createdAt: new Date().toISOString(), ...input } as ICashMovementEntry;
    this.movements.push(movement);
    return movement;
  }
  async listMovements(sessionId: string) {
    return this.movements.filter((m) => m.cashRegisterSessionId === sessionId);
  }
  async listMovementsByOrder(orderId: string) {
    return this.movements.filter((m) => m.orderId === orderId);
  }
}

function buildOrder(overrides: Partial<IOrder>): IOrder {
  return {
    id: 'o-1', orderNumber: 1, customerId: 'c-1', restaurantId: 'r-1', items: [], orderType: 'delivery',
    status: 'aguardandoConfirmacao', statusHistory: [], subtotal: 30, deliveryFee: 0, discount: 0, total: 30,
    paymentMethod: 'pix', createdAt: AFTER_MIDNIGHT.toISOString(), ...overrides,
  } as IOrder;
}

describe.each([
  // Automático com a noite de ontem indo até 02:00: às 00:30 a abertura automática do dia é tentada.
  ['automático (horário de ontem vai até 02:00)', { cashRegisterMode: 'automatic' as const }],
  ['manual', { cashRegisterMode: 'manual' as const }],
])('specs/0249 S51 — venda às 00:30 com o caixa de ontem aberto (caixa %s)', (_label, restaurantOverrides) => {
  let repository: InMemoryCashRegisterRepository;
  let service: CashRegisterService;
  let errors: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(AFTER_MIDNIGHT);
    errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    repository = new InMemoryCashRegisterRepository();
    repository.sessions.push({
      id: 'cr-ontem', restaurantId: 'r-1', businessDate: YESTERDAY, openedAt: '2026-12-04T21:00:00.000Z', openingBalance: 100, status: 'aberto',
    });
    const restaurant = {
      id: 'r-1',
      businessHours: ALL_DAYS.map((dayOfWeek) => ({ dayOfWeek, isClosed: false, openTime: '18:00', closeTime: '02:00' })),
      autoConfirmPaymentMethods: ['pix', 'creditCardOnline'],
      ...restaurantOverrides,
    };
    const restaurantRepository = { findById: jest.fn().mockResolvedValue(restaurant) } as unknown as IRestaurantRepository;
    service = new CashRegisterService(repository as unknown as ICashRegisterRepository, restaurantRepository, {} as IOrderRepository);
  });

  afterEach(() => {
    errors.mockRestore();
    jest.useRealTimers();
  });

  function expectAllInYesterdaySession(expectedCount: number) {
    expect(repository.movements).toHaveLength(expectedCount);
    expect(repository.movements.every((m) => m.cashRegisterSessionId === 'cr-ontem' && m.type === 'entrada')).toBe(true);
    expect(repository.sessions).toHaveLength(1);
    expect(repository.openCalls).toBe(0);
    expect(errors).not.toHaveBeenCalled();
  }

  // Delivery/retirada do app e retirada do totem em dinheiro/maquininha: `OrdersController.recordDeliverySaleInCashRegister`
  // ao marcar "entregue" (sem `paymentId`).
  it('app e totem — dinheiro e cartão na maquininha, ao entregar', async () => {
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-app', orderNumber: 101, amount: 40, paymentMethod: 'cash' });
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-app-2', orderNumber: 102, amount: 25, paymentMethod: 'creditCard' });
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-totem', orderNumber: 103, amount: 18, paymentMethod: 'cash' });
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-totem-2', orderNumber: 104, amount: 22, paymentMethod: 'debitCard' });

    expectAllInYesterdaySession(4);
  });

  // App (Pix/cartão online pelo Mercado Pago) e totem (Pix confirmado pelo operador): `ConfirmOnlinePaymentService`.
  it('app e totem — Pix e cartão online confirmados pelo pagamento', async () => {
    const orders: Record<string, IOrder> = {
      'o-pix': buildOrder({ id: 'o-pix', orderNumber: 105, paymentMethod: 'pix' }),
      'o-card': buildOrder({ id: 'o-card', orderNumber: 106, paymentMethod: 'creditCardOnline' }),
      'o-totem-pix': buildOrder({ id: 'o-totem-pix', orderNumber: 107, paymentMethod: 'pix', orderType: 'pickup', source: 'totem' }),
    };
    const paymentRepository = { markAsApproved: jest.fn().mockResolvedValue({ status: 'aprovado' } as IPayment) } as unknown as IPaymentRepository;
    const orderRepository = {
      transitionStatus: jest.fn().mockImplementation(async (id: string, _from: IOrder['status'], status: IOrder['status']) => ({ ...orders[id], status })),
    } as unknown as IOrderRepository;
    const whatsApp = {
      sendPaymentConfirmedMessage: jest.fn().mockResolvedValue(undefined),
      sendOrderStatusUpdate: jest.fn().mockResolvedValue(undefined),
    } as unknown as IWhatsAppNotificationService;
    const restaurantRepository = { findById: jest.fn().mockResolvedValue({ id: 'r-1', autoConfirmPaymentMethods: ['pix', 'creditCardOnline'] }) } as unknown as IRestaurantRepository;
    const confirm = new ConfirmOnlinePaymentService(paymentRepository, orderRepository, restaurantRepository, whatsApp, undefined, service);

    await confirm.confirm(orders['o-pix']);
    await confirm.confirm(orders['o-card']);
    await confirm.confirm(orders['o-totem-pix'], { manual: true });

    expectAllInYesterdaySession(3);
    expect(repository.movements.map((m) => m.paymentMethod)).toEqual(['pix', 'creditCardOnline', 'pix']);
  });

  // Mesa e balcão do PDV (o balcão fecha sozinho pelo `TableOrderService.closeOrder`): um lançamento por pagamento
  // (`paymentId`), inclusive parcial.
  it('mesa e PDV (balcão) — dinheiro e outra forma, por pagamento', async () => {
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-mesa', orderNumber: 108, amount: 50, paymentMethod: 'cash', paymentId: 'pay-1', isPartialPayment: true });
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-mesa', orderNumber: 108, amount: 30, paymentMethod: 'pix', paymentId: 'pay-2' });
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-pdv', orderNumber: 109, amount: 15, paymentMethod: 'cash', paymentId: 'pay-3' });
    await service.addAutomaticEntry({ restaurantId: 'r-1', orderId: 'o-pdv-2', orderNumber: 110, amount: 35, paymentMethod: 'creditCard', paymentId: 'pay-4' });

    expectAllInYesterdaySession(4);
  });

  it('o caixa de hoje continua sem ser aberto enquanto o de ontem não fechar (nem pela abertura automática)', async () => {
    await service.ensureAutomaticSchedule('r-1', AFTER_MIDNIGHT);

    expect(repository.openCalls).toBe(0);
    expect(repository.sessions.map((s) => s.businessDate)).toEqual([YESTERDAY]);
  });
});
