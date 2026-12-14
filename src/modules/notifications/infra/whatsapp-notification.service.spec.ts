import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IOrder, IPayment } from '../../orders/domain/entities/order.entity';
import { IPaymentRepository } from '../../orders/domain/repositories/payment.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IWhatsAppConnectionService } from '../../whatsapp-connection/domain/services/i-whatsapp-connection.service';
import { WhatsAppNotificationService } from './whatsapp-notification.service';

function buildOrder(overrides: Partial<IOrder> = {}): IOrder {
  return {
    id: 'o-1',
    orderNumber: 123,
    trackingToken: 'abc123',
    customerId: 'c-1',
    restaurantId: 'r-1',
    items: [{ id: 'i-1', productId: 'p-1', productName: 'X-Burger', quantity: 1, unitPrice: 25 }],
    orderType: 'delivery',
    deliveryAddress: 'Rua A, 123',
    status: 'aguardandoConfirmacao',
    statusHistory: [],
    subtotal: 25,
    deliveryFee: 5,
    discount: 0,
    total: 30,
    paymentMethod: 'cash',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('WhatsAppNotificationService', () => {
  function setup(
    overrides: {
      customer?: { id: string; name: string; phone?: string } | null;
      restaurant?:
        | { id: string; name: string; slug: string; whatsappConnected: boolean; notifyCustomerOnOrderConfirmed?: boolean; orderConfirmedWhatsAppTemplate?: string; notifyCustomerOnPixConfirmed?: boolean; pixConfirmedWhatsAppTemplate?: string; notifyCustomerOnPixProofRequest?: boolean; pixProofRequestWhatsAppTemplate?: string; notifyCustomerOnOrderCreated?: boolean; orderReceiptWhatsAppTemplate?: string; notifyCustomerOnOrderOutForDelivery?: boolean; orderOutForDeliveryWhatsAppTemplate?: string; notifyCustomerOnOrderPreparing?: boolean; orderPreparingWhatsAppTemplate?: string; notifyCustomerOnOrderCancelled?: boolean; orderCancelledWhatsAppTemplate?: string; notifyCustomerOnOrderDelivered?: boolean; orderDeliveredWhatsAppTemplate?: string; pixKey?: string }
        | null;
      payment?: Partial<IPayment> | null;
    } = {},
  ) {
    const customerRepository: Partial<ICustomerRepository> = {
      findById: jest
        .fn()
        .mockResolvedValue(
          overrides.customer === null
            ? null
            : (overrides.customer ?? { id: 'c-1', name: 'Ana', email: 'ana@example.com', phone: '11999999999' }),
        ),
    };
    const restaurantRepository: Partial<IRestaurantRepository> = {
      findById: jest
        .fn()
        .mockResolvedValue(
          overrides.restaurant === null
            ? null
            : (overrides.restaurant ?? {
                id: 'r-1',
                name: 'Prime Pizza',
                slug: 'primepizza',
                isActive: true,
                businessHours: [],
                minimumOrderValue: 0,
                deliveryFeeCents: 0,
                whatsappConnected: true,
              }),
        ),
    };
    const whatsAppConnectionService: Partial<IWhatsAppConnectionService> = {
      sendMessage: jest.fn().mockResolvedValue(undefined),
    };

    const service = new WhatsAppNotificationService(
      whatsAppConnectionService as IWhatsAppConnectionService,
      customerRepository as ICustomerRepository,
      restaurantRepository as IRestaurantRepository,
      overrides.payment === undefined
        ? undefined
        : ({ findByOrderId: jest.fn().mockResolvedValue(overrides.payment) } as Partial<IPaymentRepository> as IPaymentRepository),
    );

    return { service, customerRepository, restaurantRepository, whatsAppConnectionService };
  }

  describe('sendOrderReceipt', () => {
    // specs/0226 AC-B6 / REQ-B7.
    it('specs/0226 AC-B6: Pix do Mercado Pago — recibo e copia e cola usam o código da cobrança, não o da chave manual', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
        payment: { method: 'pix', status: 'pendente', provider: 'mercadopago', pixPayload: '00020101...copia-e-cola-mp' },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      const calls = (whatsAppConnectionService.sendMessage as jest.Mock).mock.calls;
      expect(calls[1]).toEqual(['r-1', '11999999999', '00020101...copia-e-cola-mp']);
      expect(calls[0][2]).not.toContain('br.gov.bcb.pix');
    });

    it('specs/0226 REQ-B7: sem cobrança do provedor (pixPayload ausente) continua com o código da chave manual', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
        payment: { method: 'pix', status: 'pendente' },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      const calls = (whatsAppConnectionService.sendMessage as jest.Mock).mock.calls;
      expect(calls[1]).toEqual(['r-1', '11999999999', expect.stringMatching(/^000201.*br\.gov\.bcb\.pix/)]);
    });

    it('AC-1: envia o recibo pro telefone do cliente quando conectado', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderReceipt(buildOrder());

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith(
        'r-1',
        '11999999999',
        expect.stringContaining('#123'),
      );
    });

    // specs/0090-integracao-ifood AC-5/REQ-8.
    it('AC-5: pedido de origem iFood nunca dispara mensagem automática', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderReceipt(buildOrder({ source: 'ifood' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    // specs/0122-integracao-99food AC-5/REQ-7.
    it('AC-5: pedido de origem 99Food nunca dispara mensagem automática', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderReceipt(buildOrder({ source: '99food' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    // specs/0212-integracao-keeta AC-5/REQ-7.
    it('AC-5: pedido de origem Keeta nunca dispara mensagem automática', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderReceipt(buildOrder({ source: 'keeta' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    // specs/0308-integracao-rappi AC-10/REQ-12.
    it('AC-10 (0308): pedido de origem Rappi nunca dispara mensagem automática', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderReceipt(buildOrder({ source: 'rappi' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('specs/0069: notifyCustomerOnOrderCreated false não envia o recibo', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderCreated: false },
      });

      await service.sendOrderReceipt(buildOrder());

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('specs/0069: usa orderReceiptWhatsAppTemplate do restaurante quando configurado', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          orderReceiptWhatsAppTemplate: 'Recibo {numeroPedido} de {nomeCliente}: {total}',
        },
      });

      await service.sendOrderReceipt(buildOrder());

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Recibo 123 de Ana: R$ 30,00');
    });

    it('specs/0069: recibo de pedido Pix leva o copia-e-cola e não a chave Pix crua do restaurante', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      const message = (whatsAppConnectionService.sendMessage as jest.Mock).mock.calls[0][2] as string;
      expect(message).toContain('Pix copia e cola: na mensagem abaixo 👇');
      expect(message).not.toContain('Chave Pix');
      expect(message).not.toContain('Beneficiário');
      expect(message).not.toContain('000201');
    });

    // specs/0073 — segundo envio só com o código.
    it('specs/0073 AC-1: pedido Pix manda uma 2ª mensagem contendo APENAS o copia-e-cola, depois do recibo', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      const calls = (whatsAppConnectionService.sendMessage as jest.Mock).mock.calls as [string, string, string][];
      // 3ª = pedido de comprovante (specs/0288), só na chave manual.
      expect(calls).toHaveLength(3);
      expect(calls[0][2]).toContain('*Pedido #123*');
      expect(calls[1]).toEqual(['r-1', '11999999999', expect.stringMatching(/^000201.*br\.gov\.bcb\.pix.*[0-9A-F]{4}$/)]);
      // Só o código: uma linha, sem texto em volta (o BR Code em si pode ter espaços, ex.: nome do beneficiário).
      expect(calls[1][2]).not.toContain('\n');
      expect(calls[1][2]).not.toContain('Pix');
    });

    it('specs/0073 AC-2: pedido que não é Pix manda só o recibo', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'cash' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('specs/0073 AC-2: Pix sem chave cadastrada no restaurante manda só o recibo', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('specs/0073 AC-3: falha na 2ª mensagem não propaga e não desfaz o recibo já enviado', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
      });
      (whatsAppConnectionService.sendMessage as jest.Mock).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));

      await expect(service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }))).resolves.toBeUndefined();

      // recibo + código (falhou) + comprovante (specs/0288 — segue mesmo com a falha do código).
      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(3);
    });

    // specs/0288-whatsapp-pedir-comprovante-pix.
    const PROOF_TEXT =
      '⚠️ Após pagar, envie o comprovante do Pix aqui nesta conversa. Seu pedido só será liberado depois da conferência do pagamento.';

    it('specs/0288 AC-1: Pix pela chave manual manda o pedido de comprovante DEPOIS do código, com o texto padrão', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      const calls = (whatsAppConnectionService.sendMessage as jest.Mock).mock.calls as [string, string, string][];
      expect(calls).toHaveLength(3);
      expect(calls[1][2]).toMatch(/^000201/);
      expect(calls[2]).toEqual(['r-1', '11999999999', PROOF_TEXT]);
    });

    it('specs/0288 AC-2: Pix do Mercado Pago (cobrança do provedor) não pede comprovante', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325' },
        payment: { method: 'pix', status: 'pendente', provider: 'mercadopago', pixPayload: '00020101...copia-e-cola-mp' },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(2);
    });

    it('specs/0288 AC-3: com o envio desligado, não pede comprovante', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, pixKey: '81507020325', notifyCustomerOnPixProofRequest: false },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(2);
    });

    it('specs/0288 AC-4: usa o template do restaurante, com placeholders', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          pixKey: '81507020325',
          pixProofRequestWhatsAppTemplate: 'Mande o comprovante do pedido #{numeroPedido}, {nomeCliente}!',
        },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      const calls = (whatsAppConnectionService.sendMessage as jest.Mock).mock.calls as [string, string, string][];
      expect(calls[2][2]).toBe('Mande o comprovante do pedido #123, Ana!');
    });

    it('specs/0073: recibo desligado não manda nem o recibo nem o código', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          pixKey: '81507020325',
          notifyCustomerOnOrderCreated: false,
        },
      });

      await service.sendOrderReceipt(buildOrder({ paymentMethod: 'pix' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('AC-3: pula o envio quando o cliente não tem telefone', async () => {
      const { service, whatsAppConnectionService } = setup({ customer: { id: 'c-1', name: 'Ana', phone: undefined } });

      await service.sendOrderReceipt(buildOrder());

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('AC-9: pula o envio quando o restaurante não tem WhatsApp conectado', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: false },
      });

      await service.sendOrderReceipt(buildOrder());

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('specs/0066 AC-3: cliente sem telefone loga o motivo (não fica silencioso)', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { service } = setup({ customer: { id: 'c-1', name: 'Ana', phone: undefined } });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }));

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('cliente sem telefone'));
      warn.mockRestore();
    });

    it('specs/0066 AC-3: restaurante sem WhatsApp conectado loga o motivo (não fica silencioso)', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { service } = setup({ restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: false } });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }));

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('não está conectado'));
      warn.mockRestore();
    });

    it('AC-4: uma falha no envio não propaga (nunca lança)', async () => {
      const { service, whatsAppConnectionService } = setup();
      (whatsAppConnectionService.sendMessage as jest.Mock).mockRejectedValue(new Error('sessão caiu'));

      await expect(service.sendOrderReceipt(buildOrder())).resolves.toBeUndefined();
    });
  });

  describe('sendOrderStatusUpdate', () => {
    it('AC-2: envia a mensagem de status pro telefone do cliente', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith(
        'r-1',
        '11999999999',
        expect.stringContaining('#123'),
      );
    });

    it('AC-3: pula quando o cliente não tem telefone', async () => {
      const { service, whatsAppConnectionService } = setup({ customer: { id: 'c-1', name: 'Ana', phone: undefined } });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('AC-4: uma falha no envio não propaga', async () => {
      const { service, whatsAppConnectionService } = setup();
      (whatsAppConnectionService.sendMessage as jest.Mock).mockRejectedValue(new Error('sessão caiu'));

      await expect(service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }))).resolves.toBeUndefined();
    });

    // specs/0063-notificacao-whatsapp-pedido-confirmado REQ-3/REQ-4/AC-2/AC-3.
    it('AC-3: notifyCustomerOnOrderConfirmed false pula o envio quando status é confirmado', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderConfirmed: false },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('notifyCustomerOnOrderConfirmed false não afeta outros status (ex.: entregue continua enviando)', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderConfirmed: false },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'entregue' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', expect.stringContaining('#123'));
    });

    it('specs/0065 AC-3: notifyCustomerOnOrderOutForDelivery false pula o envio quando status é saiuParaEntrega', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderOutForDelivery: false },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'saiuParaEntrega' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    // specs/0096 AC-2/T008 — o guard é defensivo: mesmo que um pedido de retirada chegue em
    // "saiuParaEntrega", a mensagem nunca é a de entrega, e sim a de pronto para retirada.
    it('specs/0096 AC-2: pedido de retirada em "saiuParaEntrega" manda a mensagem de pronto para retirada, nunca a de entrega', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderOutForDelivery: true },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'saiuParaEntrega', orderType: 'pickup' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith(
        'r-1',
        '11999999999',
        'Seu pedido #123 já está pronto! Você já pode retirar no restaurante.',
      );
      const message = (whatsAppConnectionService.sendMessage as jest.Mock).mock.calls[0][2] as string;
      expect(message).not.toContain('saiu para entrega');
    });

    it('specs/0065: desligar "saiu para entrega" não afeta "confirmado" (toggles independentes)', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderOutForDelivery: false },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', expect.stringContaining('#123'));
    });

    it('specs/0065 AC-2: usa orderOutForDeliveryWhatsAppTemplate do restaurante quando configurado', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          orderOutForDeliveryWhatsAppTemplate: 'Oi {nomeCliente}, o pedido #{numeroPedido} saiu!',
        },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'saiuParaEntrega' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Oi Ana, o pedido #123 saiu!');
    });

    it('specs/0065 AC-4: sem template configurado envia o texto fixo de sempre', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendOrderStatusUpdate(buildOrder({ status: 'saiuParaEntrega' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', '🛵 Ana, seu pedido #123 saiu para entrega!\n\nMuito Obrigado Pela Preferência 😄');
    });

    it('specs/0071: notifyCustomerOnOrderPreparing false não envia em "emPreparo"', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderPreparing: false },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'emPreparo' }));

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('specs/0071: usa orderPreparingWhatsAppTemplate quando configurado', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, orderPreparingWhatsAppTemplate: 'Na chapa! #{numeroPedido}' },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'emPreparo' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Na chapa! #123');
    });

    it('specs/0071: notifyCustomerOnOrderCancelled false não envia em "cancelado", mas os outros status seguem', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderCancelled: false },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'cancelado' }), 'sem estoque');
      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();

      await service.sendOrderStatusUpdate(buildOrder({ status: 'emPreparo' }));
      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('specs/0071: cancelamento usa orderCancelledWhatsAppTemplate com {motivoCancelamento}', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          orderCancelledWhatsAppTemplate: 'Cancelado #{numeroPedido}: {motivoCancelamento}',
        },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'cancelado' }), 'sem estoque');

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Cancelado #123: sem estoque');
    });

    // specs/0086-mensagens-whatsapp-pedido-entregue-pagamento-confirmado — "entregue" ganha
    // toggle/template próprios, mesmo padrão dos outros status (antes desta spec sempre enviava).
    it('specs/0086: notifyCustomerOnOrderDelivered false não envia em "entregue", mas os outros status seguem', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnOrderDelivered: false },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'entregue' }));
      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();

      await service.sendOrderStatusUpdate(buildOrder({ status: 'emPreparo' }));
      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('specs/0086: "entregue" usa orderDeliveredWhatsAppTemplate do restaurante quando configurado', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          orderDeliveredWhatsAppTemplate: 'Chegou, {nomeCliente}! #{numeroPedido}',
        },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'entregue' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Chegou, Ana! #123');
    });

    it('AC-2: usa orderConfirmedWhatsAppTemplate do restaurante quando configurado', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          orderConfirmedWhatsAppTemplate: 'Oi {nomeCliente}, pedido #{numeroPedido} confirmado!',
        },
      });

      await service.sendOrderStatusUpdate(buildOrder({ status: 'confirmado' }));

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Oi Ana, pedido #123 confirmado!');
    });
  });

  describe('sendPaymentConfirmedMessage (specs/0064)', () => {
    it('AC-4: sem template configurado envia "Pagamento confirmado do pedido #<numeroPedido>"', async () => {
      const { service, whatsAppConnectionService } = setup();

      await service.sendPaymentConfirmedMessage(buildOrder());

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Pagamento confirmado do pedido #123');
    });

    it('AC-2: usa pixConfirmedWhatsAppTemplate do restaurante, com placeholders substituídos', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: {
          id: 'r-1',
          name: 'Prime Pizza',
          slug: 'primepizza',
          whatsappConnected: true,
          pixConfirmedWhatsAppTemplate: 'Oi {nomeCliente}, Pix do pedido #{numeroPedido} recebido!',
        },
      });

      await service.sendPaymentConfirmedMessage(buildOrder());

      expect(whatsAppConnectionService.sendMessage).toHaveBeenCalledWith('r-1', '11999999999', 'Oi Ana, Pix do pedido #123 recebido!');
    });

    it('AC-3: notifyCustomerOnPixConfirmed false não envia nada', async () => {
      const { service, whatsAppConnectionService } = setup({
        restaurant: { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', whatsappConnected: true, notifyCustomerOnPixConfirmed: false },
      });

      await service.sendPaymentConfirmedMessage(buildOrder());

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('cliente sem telefone: não envia (e loga o motivo)', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { service, whatsAppConnectionService } = setup({ customer: { id: 'c-1', name: 'Ana', phone: undefined } });

      await service.sendPaymentConfirmedMessage(buildOrder());

      expect(whatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    });

    it('uma falha no envio não propaga (nunca lança)', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { service, whatsAppConnectionService } = setup();
      (whatsAppConnectionService.sendMessage as jest.Mock).mockRejectedValue(new Error('offline'));

      await expect(service.sendPaymentConfirmedMessage(buildOrder())).resolves.toBeUndefined();
    });
  });
});
