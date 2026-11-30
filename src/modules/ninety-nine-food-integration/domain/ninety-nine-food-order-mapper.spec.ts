import { mapNinetyNineFoodOrderToNewOrderInput, NinetyNineFoodOrderInfo, parsePoiAddress } from './ninety-nine-food-order-mapper';

function buildOrderInfo(overrides: Partial<NinetyNineFoodOrderInfo> = {}): NinetyNineFoodOrderInfo {
  return {
    order_id: '5764656197621845665',
    fulfillment_mode: 0,
    remark: 'sem cebola',
    price: {
      order_price: 2000,
      delivery_price: 500,
      real_pay_price: 2500,
      items_discount: 0,
      delivery_discount: 0,
    },
    receive_address: {
      name: 'Ana',
      phone: '11999998888',
      poi_address: 'R. Congonhas, 405 - Belo Horizonte - MG',
    },
    order_items: [{ app_item_id: 'item-1', name: 'X-Burguer', amount: 2, sku_price: 1000, remark: 'sem cebola' }],
    ...overrides,
  };
}

describe('mapNinetyNineFoodOrderToNewOrderInput (specs/0122-integracao-99food REQ-4)', () => {
  it('mapeia pedido de delivery com todos os campos', () => {
    const input = mapNinetyNineFoodOrderToNewOrderInput(buildOrderInfo(), 'restaurant-1', 'customer-1');

    expect(input).toMatchObject({
      customerId: 'customer-1',
      restaurantId: 'restaurant-1',
      orderType: 'delivery',
      source: '99food',
      ninetyNineFoodOrderId: '5764656197621845665',
      deliveryAddress: 'R. Congonhas, 405 - Belo Horizonte - MG',
      // specs/0122 T018 — a 99Food manda centavos: 2000 = R$ 20,00.
      subtotal: 20,
      deliveryFee: 5,
      discount: 0,
      total: 25,
      paymentMethod: 'creditCardOnline',
      notes: 'sem cebola',
    });
    expect(input.items).toEqual([
      { id: 'item-1', productId: 'item-1', productName: 'X-Burguer', quantity: 2, unitPrice: 10, notes: 'sem cebola' },
    ]);
  });

  it('fulfillment_mode 1 (self-pickup) mapeia pra orderType pickup', () => {
    const input = mapNinetyNineFoodOrderToNewOrderInput(buildOrderInfo({ fulfillment_mode: 1 }), 'restaurant-1', 'customer-1');

    expect(input.orderType).toBe('pickup');
  });

  it('sem real_pay_price, usa customer_need_paying_money como total', () => {
    const orderInfo = buildOrderInfo({
      price: { order_price: 2000, customer_need_paying_money: 2300, items_discount: 0, delivery_discount: 0 },
    });

    const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

    expect(input.total).toBe(23);
  });

  it('sem real_pay_price nem customer_need_paying_money, usa order_price como total', () => {
    const orderInfo = buildOrderInfo({ price: { order_price: 2000, items_discount: 0, delivery_discount: 0 } });

    const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

    expect(input.total).toBe(20);
  });

  it('soma items_discount + delivery_discount em discount', () => {
    const orderInfo = buildOrderInfo({ price: { order_price: 2000, items_discount: 100, delivery_discount: 50, real_pay_price: 2500 } });

    const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

    expect(input.discount).toBe(1.5);
  });

  it('nunca gera um pedido de mesa (fulfillment_mode só tem 0/1)', () => {
    const input = mapNinetyNineFoodOrderToNewOrderInput(buildOrderInfo(), 'restaurant-1', 'customer-1');

    expect(input.orderType).not.toBe('table');
  });

  // specs/0130-integracao-99-entrega.
  describe('ninetyNineFoodDeliveryAddress', () => {
    it('extrai o endereço estruturado quando os campos mínimos estão presentes', () => {
      const orderInfo = buildOrderInfo({
        receive_address: {
          name: 'Ana',
          street_name: 'Rua Ceara',
          street_number: '469',
          complement: 'Apto 283',
          district: 'Centro',
          city: 'Andradina',
          state: 'SP',
          country: 'BRASIL',
          postal_code: '06053-020',
          poi_lat: -21.1162,
          poi_lng: -51.67721,
        },
      });

      const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

      expect(input.ninetyNineFoodDeliveryAddress).toEqual({
        street: 'Rua Ceara',
        number: '469',
        complement: 'Apto 283',
        neighborhood: 'Centro',
        city: 'Andradina',
        state: 'SP',
        country: 'BRASIL',
        zipCode: '06053-020',
        lat: -21.1162,
        lng: -51.67721,
      });
    });

    it('usa house_number quando street_number não vem', () => {
      const orderInfo = buildOrderInfo({
        receive_address: { street_name: 'Rua X', house_number: '10', district: 'Bairro', city: 'SP', state: 'SP', postal_code: '01000-000' },
      });

      const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

      expect(input.ninetyNineFoodDeliveryAddress?.number).toBe('10');
    });

    it('fica ausente quando faltam campos mínimos (endereço mascarado por privacidade, plan.md "Riscos")', () => {
      const orderInfo = buildOrderInfo({
        receive_address: { name: 'privacy protection', poi_address: 'privacy protection' },
      });

      const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

      expect(input.ninetyNineFoodDeliveryAddress).toBeUndefined();
    });

    it('fica ausente quando receive_address não vem', () => {
      const orderInfo = buildOrderInfo({ receive_address: undefined });

      const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

      expect(input.ninetyNineFoodDeliveryAddress).toBeUndefined();
    });
  });

  // specs/0122 T018 — pedido real do sandbox (#24 da pizzaria em homologação, 30/11/2026).
  it('converte os centavos da 99Food em reais (pedido real do sandbox)', () => {
    const orderInfo = buildOrderInfo({
      price: { order_price: 18500, delivery_price: 100, real_pay_price: 19299, items_discount: 0, delivery_discount: 0 },
      order_items: [
        { app_item_id: 'p-1', name: 'Pizza Calabresa', amount: 1, sku_price: 4700 },
        { app_item_id: 'p-2', name: 'Pizza Margherita Especial', amount: 1, sku_price: 4500 },
        { app_item_id: 'p-3', name: 'Pizza Atum', amount: 1, sku_price: 4200 },
      ],
    });

    const input = mapNinetyNineFoodOrderToNewOrderInput(orderInfo, 'restaurant-1', 'customer-1');

    expect(input).toMatchObject({ subtotal: 185, deliveryFee: 1, total: 192.99, discount: 0 });
    expect(input.items.map((item) => item.unitPrice)).toEqual([47, 45, 42]);
  });

  // specs/0130 T017 — formato real do sandbox: campos estruturados presentes, mas alguns vazios (CEP).
  describe('endereço estruturado (specs/0130 T017)', () => {
    const POI = 'Avenida T-2, 1918 - St. Bueno, Goiânia - GO, 74215-010';

    it('CEP vazio no campo próprio: completa pelo poi_address em vez de descartar o endereço', () => {
      const input = mapNinetyNineFoodOrderToNewOrderInput(
        buildOrderInfo({
          receive_address: { poi_address: POI, street_name: 'Avenida T-2', street_number: '', house_number: '1918', district: 'St. Bueno', city: 'Goiânia', state: 'GO', postal_code: '', poi_lat: -16.69, poi_lng: -49.27 },
        }),
        'restaurant-1',
        'customer-1',
      );

      expect(input.ninetyNineFoodDeliveryAddress).toEqual({
        street: 'Avenida T-2', number: '1918', complement: undefined, neighborhood: 'St. Bueno', city: 'Goiânia', state: 'GO',
        country: 'BRASIL', zipCode: '74215-010', lat: -16.69, lng: -49.27,
      });
    });

    it('vários campos vazios: monta tudo a partir do poi_address', () => {
      const input = mapNinetyNineFoodOrderToNewOrderInput(
        buildOrderInfo({ receive_address: { poi_address: POI, street_name: '', district: '', city: '', state: '', postal_code: '' } }),
        'restaurant-1',
        'customer-1',
      );

      expect(input.ninetyNineFoodDeliveryAddress).toMatchObject({ street: 'Avenida T-2', number: '1918', neighborhood: 'St. Bueno', city: 'Goiânia', state: 'GO', zipCode: '74215-010' });
    });

    it('sem dados suficientes (nem campos nem poi_address no formato): não monta endereço', () => {
      const input = mapNinetyNineFoodOrderToNewOrderInput(
        buildOrderInfo({ receive_address: { poi_address: 'Endereço sendo processado', street_name: '', postal_code: '' } }),
        'restaurant-1',
        'customer-1',
      );

      expect(input.ninetyNineFoodDeliveryAddress).toBeUndefined();
    });

    it('parsePoiAddress lê o formato da 99 (rua, número - bairro, cidade - UF, CEP)', () => {
      expect(parsePoiAddress(POI)).toEqual({ street: 'Avenida T-2', number: '1918', neighborhood: 'St. Bueno', city: 'Goiânia', state: 'GO', zipCode: '74215-010' });
    });
  });
});
