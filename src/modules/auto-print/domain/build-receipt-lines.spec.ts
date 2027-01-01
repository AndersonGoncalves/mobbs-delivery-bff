import { buildReceiptLines } from './build-receipt-lines';
import { IOrder } from '../../orders/domain/entities/order.entity';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { ICustomer } from '../../customers/domain/entities/customer.entity';

function buildOrder(overrides: Partial<IOrder> = {}): IOrder {
  return {
    id: 'o-1',
    orderNumber: 38,
    trackingToken: 'tok-1',
    customerId: 'c-1',
    restaurantId: 'r-1',
    items: [
      { id: 'i-1', productId: 'p-1', productName: 'So Frango 26CM', quantity: 2, unitPrice: 18 },
      { id: 'i-2', productId: 'p-2', productName: 'Carne do sol com queijo 26CM', quantity: 2, unitPrice: 24 },
    ],
    orderType: 'pickup',
    status: 'confirmado',
    statusHistory: [],
    subtotal: 84,
    deliveryFee: 0,
    discount: 0,
    total: 84,
    paymentMethod: 'creditCard',
    createdAt: '2026-10-13T19:19:00.000Z',
    ...overrides,
  };
}

function buildRestaurant(overrides: Partial<IRestaurant> = {}): IRestaurant {
  return { id: 'r-1', name: 'Excelentíssimo', phone: '85989176835', document: '16800957000152', ...overrides } as IRestaurant;
}

function buildCustomer(overrides: Partial<ICustomer> = {}): ICustomer {
  return { id: 'c-1', name: 'Anderson', email: 'anderson@x.com', phone: '85986404604', ...overrides };
}

describe('buildReceiptLines (specs/0139-impressao-automatica-bridge)', () => {
  // QA B15 (04/12/2026) — servidor em UTC: o balcão das 07:30 saía "10:30" no cupom.
  it('specs/0249 S41: cashback usado sai numa linha própria; sem cashback, não sai', () => {
    const withCashback = buildReceiptLines(buildOrder({ cashbackUsed: 5 }), buildRestaurant(), buildCustomer()).map((line) => line.text);
    expect(withCashback).toContain('Cashback: -R$5,00');

    const without = buildReceiptLines(buildOrder(), buildRestaurant(), buildCustomer()).map((line) => line.text);
    expect(without.some((text) => text.startsWith('Cashback:'))).toBe(false);
  });

  it('QA B15: horário do pedido sai no horário de Brasília, não no fuso do servidor', () => {
    const lines = buildReceiptLines(buildOrder({ createdAt: '2026-12-04T10:30:00.000Z' }), buildRestaurant(), buildCustomer());

    expect(lines.map((line) => line.text)).toContain('Horario: 04/12/2026 07:30');
  });

  it('reproduz o cabeçalho, ID/horário/tipo e totais sem acento, igual a OrderPrintArea.tsx', () => {
    const lines = buildReceiptLines(buildOrder(), buildRestaurant(), buildCustomer());
    const texts = lines.map((line) => line.text);

    expect(texts).toContain('EXCELENTISSIMO');
    expect(texts).toContain('Tel: 85989176835');
    expect(texts).toContain('CNPJ: 16800957000152');
    expect(texts).toContain('ID PEDIDO: 38');
    expect(texts).toContain('Horario: 13/10/2026 16:19');
    expect(texts).toContain('Tipo: RETIRADA BALCAO');
    expect(texts).toContain('NOME: ANDERSON');
    expect(texts).toContain('Fone: 85986404604');
    expect(texts).toContain('ITENS (4)');
    expect(texts).toContain('# 2x So Frango 26CM R$36,00');
    expect(texts).toContain('# 2x Carne do sol com queijo 26CM R$48,00');
    expect(texts).toContain('Itens (4): R$84,00');
    expect(texts).toContain('Desconto: R$0,00');
    // specs/0385 REQ-14 — item e totais também vão como nome/valor para o app de impressão alinhar o valor à direita.
    expect(lines.find((line) => line.text === '# 2x So Frango 26CM R$36,00')?.row).toEqual({ left: '# 2x So Frango 26CM', right: 'R$36,00' });
    expect(lines.find((line) => line.text === 'Itens (4): R$84,00')?.row).toEqual({ left: 'Itens (4):', right: 'R$84,00' });
    expect(lines.find((line) => line.text.startsWith('TOTAL:'))).toMatchObject({ bold: true, row: { left: 'TOTAL:' } });
    expect(lines.find((line) => line.text === 'ID PEDIDO: 38')?.row).toBeUndefined();
    expect(texts).toContain('Entrega: R$0,00');
    expect(texts).toContain('TOTAL: R$84,00');
    expect(texts).toContain('Pagamento: Cartao de Credito Maquininha');
    expect(texts).toContain('-- BsDelivery --');
  });

  it('marca TOTAL e o nome do restaurante como negrito (bold), resto não', () => {
    const lines = buildReceiptLines(buildOrder(), buildRestaurant(), buildCustomer());

    expect(lines.find((line) => line.text === 'EXCELENTISSIMO')?.bold).toBe(true);
    expect(lines.find((line) => line.text === 'TOTAL: R$84,00')?.bold).toBe(true);
    expect(lines.find((line) => line.text.startsWith('ID PEDIDO'))?.bold).toBeFalsy();
  });

  it('pedido de entrega mostra o endereço sem acento', () => {
    const lines = buildReceiptLines(
      buildOrder({ orderType: 'delivery', deliveryAddress: 'Rua São José, 10' }),
      buildRestaurant(),
      buildCustomer(),
    );

    expect(lines.map((line) => line.text)).toContain('Endereco: Rua Sao Jose, 10');
  });

  it('sem customer resolvido, não quebra e não mostra NOME/Fone', () => {
    const lines = buildReceiptLines(buildOrder(), buildRestaurant(), null);

    expect(lines.map((line) => line.text).some((text) => text.startsWith('NOME:'))).toBe(false);
  });

  it('item com seleção aninhada aparece indentado, sem acento', () => {
    const order = buildOrder({
      items: [
        {
          id: 'i-1',
          productId: 'p-1',
          productName: 'Pizza',
          quantity: 1,
          unitPrice: 50,
          selections: [
            { groupName: 'Borda', optionName: 'Catupiry', priceDelta: 8, nestedSelections: [{ groupName: 'Extra', optionName: 'Bacon', priceDelta: 4 }] },
          ],
          notes: 'sem cebola',
        },
      ],
    });
    const lines = buildReceiptLines(order, buildRestaurant(), buildCustomer());
    const texts = lines.map((line) => line.text);

    expect(texts.some((text) => text.includes('Borda: Catupiry'))).toBe(true);
    expect(texts.some((text) => text.includes('Extra: Bacon'))).toBe(true);
    expect(texts).toContain('  Obs.: sem cebola');
  });

  // Pedido explícito do usuário (16/11/2026) — achado real: linha tracejada fixa (32 traços)
  // ficava curta porque a largura real da impressora (default 48) é maior. `divider: true` deixa
  // a bridge desenhar a linha na largura certa via `drawLine()`, em vez do BFF adivinhar um número.
  it('AC-9 (specs/0379): item por peso sai com o valor e a linha "0,452 kg x R$59,90/kg"; conta como 1 item', () => {
    const order = buildOrder({
      items: [
        { id: 'i-1', productId: 'kg-1', productName: 'Refeição por quilo', quantity: 0.452, unitPrice: 59.9, soldByWeight: true, unit: 'KG' },
        { id: 'i-2', productId: 'p-2', productName: 'Suco', quantity: 2, unitPrice: 6 },
      ],
      subtotal: 39.07,
      total: 39.07,
    });
    const texts = buildReceiptLines(order, buildRestaurant(), buildCustomer()).map((line) => line.text);
    expect(texts).toContain('# Refeicao por quilo R$27,07');
    expect(texts).toContain('  0,452 kg x R$59,90/kg');
    expect(texts).toContain('# 2x Suco R$12,00');
    expect(texts).toContain('ITENS (3)');
  });

  it('T045 (specs/0379): comanda do self-service sai como "Comanda: 23" + "Mesa: 5", com a linha em kg', () => {
    const order = buildOrder({
      orderType: 'table',
      tableName: 'Comanda 23',
      comandaNumber: 23,
      comandaTable: '5',
      items: [{ id: 'i-1', productId: 'kg-1', productName: 'Refeição por quilo', quantity: 0.452, unitPrice: 59.9, soldByWeight: true, unit: 'KG' }],
      subtotal: 27.07,
      total: 27.07,
    });
    const texts = buildReceiptLines(order, buildRestaurant(), buildCustomer()).map((line) => line.text);
    expect(texts).toContain('Comanda: 23');
    expect(texts).toContain('Mesa: 5');
    expect(texts).not.toContain('Mesa: Comanda 23');
    expect(texts).toContain('  0,452 kg x R$59,90/kg');
  });

  it('mesa comum continua "Mesa: 4" e balcão "Balcao"', () => {
    const mesa = buildReceiptLines(buildOrder({ orderType: 'table', tableName: '4' }), buildRestaurant(), buildCustomer()).map((line) => line.text);
    expect(mesa).toContain('Mesa: 4');
    const balcao = buildReceiptLines(buildOrder({ orderType: 'table', tableName: undefined }), buildRestaurant(), buildCustomer()).map((line) => line.text);
    expect(balcao).toContain('Balcao');
  });

  it('usa divider em vez de texto cru de traços nas linhas separadoras', () => {
    const lines = buildReceiptLines(buildOrder(), buildRestaurant(), buildCustomer());

    expect(lines.filter((line) => line.divider).length).toBeGreaterThan(0);
    expect(lines.some((line) => line.text.includes('-----'))).toBe(false);
  });

  // Pedido explícito do usuário (17/11/2026) — mesa/balcão passa a entrar na fila automática,
  // então `buildReceiptLines` precisa do mesmo branch de totais/pagamento que `OrderPrintArea.tsx`
  // já tinha só pro ticket impresso via navegador.
  describe('mesa/balcão (17/11/2026)', () => {
    function buildTableOrder(overrides: Partial<IOrder> = {}): IOrder {
      return buildOrder({
        orderType: 'table',
        tableName: 'Mesa 5',
        subtotal: 100,
        deliveryFee: 0,
        total: 100,
        ...overrides,
      });
    }

    it('mostra "Mesa: {nome}" no cabeçalho quando tableName está presente', () => {
      const lines = buildReceiptLines(buildTableOrder({ tableName: 'Mesa da Varanda' }), buildRestaurant(), null);

      expect(lines.map((line) => line.text)).toContain('Mesa: Mesa da Varanda');
    });

    it('mostra "Balcao" quando não há tableName', () => {
      const lines = buildReceiptLines(buildTableOrder({ tableName: undefined }), buildRestaurant(), null);

      expect(lines.map((line) => line.text)).toContain('Balcao');
    });

    it('mostra Subtotal, Taxa de servico, Couvert e o ajuste, em vez de Itens/Desconto/Entrega', () => {
      const lines = buildReceiptLines(
        buildTableOrder({
          serviceChargeAmount: 10,
          coverCharge: 15,
          tableAdjustment: { type: 'discount', mode: 'fixed', value: 5, description: 'cortesia' },
          total: 120,
        }),
        buildRestaurant(),
        null,
      );
      const texts = lines.map((line) => line.text);

      expect(texts).toContain('Subtotal: R$100,00');
      expect(texts).toContain('Taxa de servico: R$10,00');
      expect(texts).toContain('Couvert: R$15,00');
      expect(texts).toContain('Desconto (cortesia): R$5,00');
      expect(texts).not.toContain('Itens (4): R$100,00');
      expect(texts.some((text) => text.startsWith('Entrega:'))).toBe(false);
    });

    it('não mostra taxa de servico/couvert/ajuste quando ausentes', () => {
      const lines = buildReceiptLines(buildTableOrder(), buildRestaurant(), null);
      const texts = lines.map((line) => line.text);

      expect(texts.some((text) => text.startsWith('Taxa de servico'))).toBe(false);
      expect(texts.some((text) => text.startsWith('Couvert'))).toBe(false);
      expect(texts.some((text) => text.startsWith('Desconto') || text.startsWith('Acrescimo'))).toBe(false);
    });

    it('mostra uma linha "Pago (forma)" por pagamento de tablePayments, em vez de "Pagamento:"', () => {
      const lines = buildReceiptLines(
        buildTableOrder({
          tablePayments: [
            { id: 'pay-1', method: 'cash', amount: 60, paidAt: '2026-11-17T20:00:00.000Z', paidBy: 'op-1' },
            { id: 'pay-2', method: 'pix', amount: 40, paidAt: '2026-11-17T20:01:00.000Z', paidBy: 'op-1' },
          ],
        }),
        buildRestaurant(),
        null,
      );
      const texts = lines.map((line) => line.text);

      expect(texts).toContain('Pago (Dinheiro): R$60,00');
      expect(texts).toContain('Pago (Pix): R$40,00');
      expect(texts.some((text) => text.startsWith('Pagamento:'))).toBe(false);
    });
  });
});

describe('buildReceiptLines — specs/0249 S69 (pago online ou a cobrar)', () => {
  const texts = (order: Partial<IOrder>, status?: Parameters<typeof buildReceiptLines>[3]) =>
    buildReceiptLines(buildOrder(order), buildRestaurant(), buildCustomer(), status).map((line) => line.text);

  it('Pix automático aprovado: "PAGO ONLINE - nao cobrar", sem "A COBRAR"', () => {
    const lines = texts({ paymentMethod: 'pix', orderType: 'delivery' }, 'aprovado');
    expect(lines).toContain('Pagamento: Pix');
    expect(lines).toContain('PAGO ONLINE - nao cobrar');
    expect(lines.some((text) => text.startsWith('A COBRAR'))).toBe(false);
  });

  it('cartão online aprovado também sai como pago online', () => {
    expect(texts({ paymentMethod: 'creditCardOnline' }, 'aprovado')).toContain('PAGO ONLINE - nao cobrar');
  });

  it.each([undefined, 'pendente', 'estornado', 'cancelado'] as const)('Pix com pagamento %s: "A COBRAR" com o total', (status) => {
    const lines = texts({ paymentMethod: 'pix', total: 84 }, status);
    expect(lines).toContain('A COBRAR: R$84,00');
    expect(lines).not.toContain('PAGO ONLINE - nao cobrar');
  });

  it('dinheiro com troco: "A COBRAR" e a linha do troco', () => {
    const lines = texts({ paymentMethod: 'cash', total: 84, cashChangeFor: 100 });
    expect(lines).toContain('A COBRAR: R$84,00');
    expect(lines).toContain('Troco para R$100,00: R$16,00');
  });

  it('maquininha nunca sai como pago online, mesmo com registro aprovado', () => {
    expect(texts({ paymentMethod: 'creditCard', total: 84 }, 'aprovado')).toContain('A COBRAR: R$84,00');
  });

  it('mesa/balcão continua com "Pago (forma)" e sem "A COBRAR"', () => {
    const lines = texts({ orderType: 'table', tablePayments: [{ id: 'tp-1', method: 'cash', amount: 84 }] } as Partial<IOrder>);
    expect(lines.some((text) => text.startsWith('A COBRAR'))).toBe(false);
  });
});


describe('specs/0360 REQ-22 — pedido agendado', () => {
  it('AC-11: traz "AGENDADO PARA" logo abaixo do horário do pedido', () => {
    const texts = buildReceiptLines(buildOrder({ scheduledFor: '2026-12-23T15:00:00.000Z' }), buildRestaurant(), buildCustomer()).map((line) => line.text);
    const index = texts.findIndex((text) => text.startsWith('Horario:'));
    expect(texts[index + 1]).toBe('AGENDADO PARA: 23/12 12:00');
  });

  it('pedido "para agora" não tem a linha', () => {
    const texts = buildReceiptLines(buildOrder(), buildRestaurant(), buildCustomer()).map((line) => line.text);
    expect(texts.some((text) => text.startsWith('AGENDADO'))).toBe(false);
  });
});
