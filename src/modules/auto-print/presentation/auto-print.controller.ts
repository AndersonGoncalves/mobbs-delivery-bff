import type { Request, Response, Server } from 'restify';
import { NotFoundError, UnprocessableEntityError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IOrder } from '../../orders/domain/entities/order.entity';
import { customerForOrderView } from '../../customers/domain/customer-restaurant-link';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IPaymentRepository } from '../../orders/domain/repositories/payment.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { buildReceiptLines, ReceiptPaymentStatus } from '../domain/build-receipt-lines';
import { buildCancelNoticeLines } from '../domain/build-cancel-notice-lines';
import { buildFiscalReceiptLines } from '../domain/build-fiscal-receipt-lines';
import { recordAudit } from '../../audit-log/domain/audit-recorder';
import { computeAutoPrintHealth, countLatePendingOrders } from '../domain/compute-auto-print-health';

/** specs/0239 REQ-1 — a hora da consulta do bridge vai pro banco no máximo 1×/min por restaurante. */
const POLL_TOUCH_THROTTLE_MS = 60_000;

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0139-impressao-automatica-bridge — duas famílias de rotas:
 * - `/restaurants/me/print-queue/...`: autenticadas pelo bridge local (`printApiKeyMiddleware`,
 *   header `X-Print-Api-Key`, REQ-2/REQ-3), listam e confirmam a impressão de pedidos.
 * - `/restaurants/me/auto-print/...`: autenticadas pelo operador logado (REQ-5/REQ-6/REQ-7),
 *   configuração visível na retaguarda ("Impressão automática").
 */
export class AutoPrintController extends BaseRouter {
  private readonly lastPollTouchByRestaurant = new Map<string, number>();

  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly customerRepository: ICustomerRepository,
    private readonly printApiKeyMiddleware: AsyncHandler,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    /** specs/0249 S69 — situação do pagamento online no cupom ("PAGO ONLINE" / "A COBRAR"). Opcional: sem ele, o cupom
     * diz "A COBRAR" (o seguro é cobrar a mais do que deixar de avisar). */
    private readonly paymentRepository?: Pick<IPaymentRepository, 'findByOrderId'>,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const bridgeAuthenticated: AsyncHandler[] = [this.printApiKeyMiddleware];
    const operatorAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];

    // REQ-2/REQ-4 — lista os pedidos pendentes já no formato pronto pra imprimir (`ReceiptLine[]`),
    // junto do intervalo de consulta configurado (REQ-5) pra o bridge ajustar o próprio loop sem
    // precisar de uma segunda chamada.
    application.get('/restaurants/me/print-queue/pending', ...bridgeAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      await this.touchPoll(req.restaurantId!);

      // specs/0143-correcao-gatilho-impressao-automatica T004 — achado testando em produção: o
      // switch "Impressão automática" (REQ-5 de specs/0139) estava salvo mas nunca checado aqui,
      // então desligar o switch não parava nada. Desligado -> fila sempre vazia, sem erro (o
      // bridge continua rodando e consultando no intervalo configurado; volta a receber pedidos
      // assim que o operador ligar de novo, sem precisar reiniciar o bridge).
      if (!restaurant!.autoPrintEnabled) {
        res.json(200, { pollIntervalSeconds: restaurant!.autoPrintIntervalSeconds, orders: [] });
        return;
      }

      // specs/0156-filtro-idade-impressao-automatica REQ-1.
      const orders = await this.orderRepository.findPendingAutoPrint(
        req.restaurantId!,
        restaurant!.autoPrintMaxAgeMinutes ?? 5,
      );

      const pending = await Promise.all(
        orders.map(async (order) => {
          const customer = await this.customerForPrint(order);
          return { orderId: order.id, lines: buildReceiptLines(order, restaurant!, customer, await this.paymentStatusOf(order)) };
        }),
      );

      res.json(200, { pollIntervalSeconds: restaurant!.autoPrintIntervalSeconds, orders: pending });
    });

    // specs/0239 REQ-2 — estado da impressão pra bolinha do menu (o bridge pode estar em outro computador:
    // quem sabe é o servidor, pela última consulta à fila e pelos pedidos que ficaram sem imprimir).
    application.get('/restaurants/me/auto-print/status', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      const now = new Date();
      const pending = restaurant!.autoPrintEnabled
        ? await this.orderRepository.findPendingAutoPrint(req.restaurantId!, restaurant!.autoPrintMaxAgeMinutes ?? 5)
        : [];
      res.json(
        200,
        computeAutoPrintHealth({
          enabled: restaurant!.autoPrintEnabled,
          intervalSeconds: restaurant!.autoPrintIntervalSeconds,
          lastPolledAt: restaurant!.autoPrintLastPolledAt,
          // Mesmo critério do selo "Aberto/Fechado" da retaguarda (botão de abrir/fechar), não o horário
          // cadastrado: loja aberta fora do horário está trabalhando e o alarme tem que valer.
          openNow: restaurant!.isActive,
          latePendingCount: countLatePendingOrders(pending, now),
          now,
        }),
      );
    });

    // REQ-3 — idempotente: confirmar de novo o mesmo pedido não dá erro nem reimprime.
    application.post('/restaurants/me/print-queue/:orderId/printed', ...bridgeAuthenticated, async (req: Request, res: Response) => {
      await this.orderRepository.markAutoPrinted(req.params.orderId, req.restaurantId!);
      res.send(204);
    });

    // Só após sucesso do bridge ou confirmação explícita do operador no fallback do navegador.
    application.post('/restaurants/me/orders/:id/printed', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.id);
      if (!order || order.restaurantId !== req.restaurantId) {
        throw new NotFoundError('Pedido não encontrado');
      }
      await this.orderRepository.markAutoPrinted(order.id, req.restaurantId!);
      res.send(204);
    });

    // Pedido explícito do usuário (16/11/2026) — mesmo padrão da fila acima, pro cupom fiscal
    // simplificado: qualquer pedido (mesa, balcão, delivery, retirada) com nota emitida ainda não
    // impressa. Fila separada da do ticket normal — um pedido pode estar pendente nas duas ao
    // mesmo tempo, a bridge imprime os dois (dois papéis). Achado da revisão (16/11/2026) — mesmo
    // switch e mesma janela de idade do ticket normal (linhas acima): sem isso, desligar
    // "Impressão automática" não pararia o cupom fiscal, e a bridge reconectando depois de ficar
    // offline imprimiria todas as notas represadas de uma vez.
    application.get('/restaurants/me/fiscal-print-queue/pending', ...bridgeAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant!.autoPrintEnabled) {
        res.json(200, { orders: [] });
        return;
      }
      const orders = await this.orderRepository.findPendingFiscalPrint(req.restaurantId!, restaurant!.autoPrintMaxAgeMinutes ?? 5);
      // Pedido explícito do usuário (16/11/2026) — seção "CONSUMIDOR" do cupom: só identifica o
      // cliente quando ele tem CPF/CNPJ cadastrado (`Customer.document`) — nunca enviamos esse
      // dado pra FocusNFe (a nota em si sempre sai anônima), isso é só uma informação a mais no
      // papel impresso, não altera o documento fiscal oficial.
      const pending = await Promise.all(
        orders.map(async (order) => {
          const customer = await this.customerForPrint(order);
          return { orderId: order.id, lines: buildFiscalReceiptLines(order, restaurant!, customer) };
        }),
      );
      res.json(200, { orders: pending });
    });

    // Idempotente, mesmo padrão de `/print-queue/:orderId/printed`.
    application.post('/restaurants/me/fiscal-print-queue/:orderId/printed', ...bridgeAuthenticated, async (req: Request, res: Response) => {
      await this.orderRepository.markFiscalPrinted(req.params.orderId, req.restaurantId!);
      res.send(204);
    });

    // specs/0249 S68 (REQ-68) — avisos de cancelamento de pedidos que já tinham saído na impressora. Mesmo switch e
    // mesma janela das outras filas; bridge antiga (sem esta fila) simplesmente não consulta.
    application.get('/restaurants/me/cancel-print-queue/pending', ...bridgeAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant!.autoPrintEnabled) {
        res.json(200, { orders: [] });
        return;
      }
      const orders = await this.orderRepository.findPendingCancelNoticePrint(req.restaurantId!, restaurant!.autoPrintMaxAgeMinutes ?? 5);
      res.json(200, { orders: orders.map((order) => ({ orderId: order.id, lines: buildCancelNoticeLines(order, restaurant!) })) });
    });

    // specs/0249 S68 — idempotente, mesmo padrão de `/print-queue/:orderId/printed`.
    application.post('/restaurants/me/cancel-print-queue/:orderId/printed', ...bridgeAuthenticated, async (req: Request, res: Response) => {
      await this.orderRepository.markCancelNoticePrinted(req.params.orderId, req.restaurantId!);
      res.send(204);
    });

    // REQ-6/REQ-7 — regenerar invalida a chave anterior (a antiga simplesmente não casa mais com
    // nenhum restaurante em `findByAutoPrintApiKey`).
    application.post('/restaurants/me/auto-print/regenerate-key', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.regenerateAutoPrintApiKey(req.restaurantId!);
      recordAudit(req, {
        area: 'configuracoes',
        action: 'auto_print.key_regenerated',
        description: 'Gerou uma nova chave da impressão automática (a anterior parou de funcionar)',
      });
      res.json(200, { autoPrintApiKey: restaurant.autoPrintApiKey });
    });

    // specs/0147-impressao-manual-direta-bridge REQ-1/REQ-2/REQ-3 — mesmas linhas da fila
    // automática, só que sob demanda pra um pedido específico: o botão "Imprimir" da retaguarda
    // usa isso pra mandar pro bridge local imprimir na hora, em vez de abrir o diálogo do
    // navegador. Só delivery/pickup (mesmo escopo de `buildReceiptLines`) — mesa/balcão tem um
    // formato de totais diferente, fora de escopo aqui.
    application.get('/restaurants/me/orders/:orderId/receipt-lines', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.orderId);
      if (!order || order.restaurantId !== req.restaurantId) {
        throw new NotFoundError('Pedido não encontrado');
      }
      if (order.orderType === 'table') {
        throw new UnprocessableEntityError('Impressão direta não suporta pedido de mesa/balcão');
      }

      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      const customer = await this.customerForPrint(order);
      res.json(200, { lines: buildReceiptLines(order, restaurant!, customer, await this.paymentStatusOf(order)) });
    });
  }

  /** specs/0249 S69 — só delivery/retirada usam (mesa/balcão já imprime "Pago (forma): R$"). */
  /** specs/0361 REQ-13 — venda lançada pela loja com telefone de cadastro que não é dela: só o nome digitado. */
  private async customerForPrint(order: IOrder) {
    const customer = await this.customerRepository.findById(order.customerId);
    return customer ? customerForOrderView(customer, order) : customer;
  }

  private async paymentStatusOf(order: IOrder): Promise<ReceiptPaymentStatus> {
    if (order.orderType === 'table' || !this.paymentRepository) return undefined;
    return (await this.paymentRepository.findByOrderId(order.id))?.status;
  }

  private async touchPoll(restaurantId: string): Promise<void> {
    const now = Date.now();
    const last = this.lastPollTouchByRestaurant.get(restaurantId);
    if (last !== undefined && now - last < POLL_TOUCH_THROTTLE_MS) return;
    this.lastPollTouchByRestaurant.set(restaurantId, now);
    await this.restaurantRepository.touchAutoPrintPoll(restaurantId, new Date(now).toISOString());
  }
}
