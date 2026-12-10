import { assertDeliveryCityServed } from './assert-delivery-city';

// specs/0249 S46 — taxa fixa: recusa endereço fora da cidade da loja / cidades atendidas.
describe('assertDeliveryCityServed', () => {
  const restaurant = { deliveryFeeMode: 'fixed', address: { city: 'Fortaleza' }, servedCities: ['Caucaia'] };

  it('aceita a cidade da loja, sem diferenciar acento e maiúscula', () => {
    expect(() => assertDeliveryCityServed({ ...restaurant, address: { city: 'São Paulo' } }, { orderType: 'delivery', deliveryCity: ' sao  paulo ' })).not.toThrow();
  });

  it('aceita uma das cidades atendidas', () => {
    expect(() => assertDeliveryCityServed(restaurant, { orderType: 'delivery', deliveryCity: 'Caucaia' })).not.toThrow();
  });

  it('recusa outra cidade, dizendo onde entrega', () => {
    expect(() => assertDeliveryCityServed(restaurant, { orderType: 'delivery', deliveryCity: 'Maracanaú' })).toThrow(
      'Não entregamos em Maracanaú. Entregamos em: Fortaleza, Caucaia.',
    );
  });

  it('também vale para entrega grátis', () => {
    expect(() => assertDeliveryCityServed({ ...restaurant, deliveryFeeMode: 'free' }, { orderType: 'delivery', deliveryCity: 'Maracanaú' })).toThrow();
  });

  it('não confere retirada, taxa por bairro, app antigo sem cidade nem loja sem cidade', () => {
    expect(() => assertDeliveryCityServed(restaurant, { orderType: 'pickup', deliveryCity: 'Maracanaú' })).not.toThrow();
    expect(() => assertDeliveryCityServed({ ...restaurant, deliveryFeeMode: 'byNeighborhood' }, { orderType: 'delivery', deliveryCity: 'Maracanaú' })).not.toThrow();
    expect(() => assertDeliveryCityServed(restaurant, { orderType: 'delivery' })).not.toThrow();
    expect(() => assertDeliveryCityServed({ deliveryFeeMode: 'fixed' }, { orderType: 'delivery', deliveryCity: 'Maracanaú' })).not.toThrow();
  });

  // specs/0275 REQ-4 — com a taxa dos demais bairros, qualquer bairro tem taxa: a cidade volta a limitar a área.
  it('specs/0275 AC-4: por bairro com taxa dos demais bairros recusa outra cidade e aceita a da loja', () => {
    const byNeighborhood = { ...restaurant, deliveryFeeMode: 'byNeighborhood', deliveryFeeOtherNeighborhoodsCents: 1200 };
    expect(() => assertDeliveryCityServed(byNeighborhood, { orderType: 'delivery', deliveryCity: 'Maracanaú' })).toThrow('Não entregamos em Maracanaú');
    expect(() => assertDeliveryCityServed(byNeighborhood, { orderType: 'delivery', deliveryCity: 'Fortaleza' })).not.toThrow();
  });
});
