import { mapRappiOrderToNewOrderInput, RappiOrderPayload } from './rappi-order-mapper';

const DOC_EXAMPLE: RappiOrderPayload = {
  order_detail: {
    order_id: 392625,
    cooking_time: 10,
    delivery_method: 'delivery',
    payment_method: 'cc',
    delivery_information: { street_name: 'Rua A', street_number: '10', neighborhood: 'Centro', complement: 'Ap 2', postal_code: '01000000', city: 'São Paulo' },
    totals: { total_products: 46, total_discounts: 5, total_order: 49, charges: { shipping: 8, service_fee: 1 } },
    items: [
      { sku: 'PIZ-1', id: '1', name: 'Pizza', type: 'PRODUCT', price: 40, quantity: 1, comments: 'Sem cebola', subitems: [{ id: '2', name: 'Borda', price: 3, quantity: 2 }] },
    ],
  },
  customer: { first_name: 'Ana', last_name: 'Souza', phone_number: '11999990000' },
  store: { internal_id: 9001, external_id: 'ext', name: 'Loja' },
};

describe('mapRappiOrderToNewOrderInput (specs/0308-integracao-rappi REQ-5)', () => {
  it('AC-4: itens com complementos, valores, endereço, origem e ids da Rappi; pago pela plataforma', () => {
    const input = mapRappiOrderToNewOrderInput(DOC_EXAMPLE, 'r-1', 'c-1');

    expect(input).toEqual(expect.objectContaining({
      restaurantId: 'r-1',
      customerId: 'c-1',
      source: 'rappi',
      rappiOrderId: '392625',
      rappiStoreId: '9001',
      orderType: 'delivery',
      subtotal: 46,
      deliveryFee: 8,
      discount: 5,
      total: 49,
      paymentMethod: 'creditCardOnline',
      deliveryAddress: 'Rua A, 10 - Ap 2 - Centro - São Paulo - 01000000',
    }));
    expect(input.items[0]).toEqual({
      id: 'PIZ-1',
      productId: 'PIZ-1',
      productName: 'Pizza',
      quantity: 1,
      unitPrice: 40,
      notes: 'Sem cebola',
      selections: [{ groupName: 'Complementos', optionName: '2x Borda', priceDelta: 6 }],
    });
  });

  it('retirada sem bloco customer e com campos ausentes não lança', () => {
    const input = mapRappiOrderToNewOrderInput(
      { order_detail: { order_id: '77', delivery_method: 'pickup', items: [{ name: 'Suco', price: '7.5' }] }, store: { internal_id: '5' } },
      'r-1',
      'c-1',
    );
    expect(input.orderType).toBe('pickup');
    expect(input.deliveryAddress).toBeUndefined();
    expect(input.items[0]).toEqual(expect.objectContaining({ productName: 'Suco', quantity: 1, unitPrice: 7.5 }));
    expect(input.subtotal).toBe(7.5);
    expect(input.total).toBe(7.5);
  });

  it('totals em formato de array (como na tabela da doc) também é lido', () => {
    const input = mapRappiOrderToNewOrderInput(
      { order_detail: { order_id: 1, totals: [{ total_products: 20 }, { total_order: 25 }], items: [] }, store: { internal_id: 1 } },
      'r-1',
      'c-1',
    );
    expect(input.subtotal).toBe(20);
    expect(input.total).toBe(25);
  });
});
