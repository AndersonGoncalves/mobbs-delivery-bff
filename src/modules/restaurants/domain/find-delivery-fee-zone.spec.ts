import { findDeliveryFeeZone, resolveNeighborhoodFeeCents } from './find-delivery-fee-zone';

const zones = [
  { neighborhood: 'Centro', feeCents: 500 },
  { neighborhood: 'Presidente Kennedy', feeCents: 800 },
];

describe('findDeliveryFeeZone', () => {
  it('acha a zona ignorando caixa e espaços nas pontas', () => {
    expect(findDeliveryFeeZone(zones, '  centro ')?.feeCents).toBe(500);
    expect(findDeliveryFeeZone(zones, 'PRESIDENTE KENNEDY')?.feeCents).toBe(800);
  });

  it('bairro sem zona cadastrada, vazio ou ausente devolve undefined', () => {
    expect(findDeliveryFeeZone(zones, 'Aldeota')).toBeUndefined();
    expect(findDeliveryFeeZone(zones, '   ')).toBeUndefined();
    expect(findDeliveryFeeZone(zones, undefined)).toBeUndefined();
  });
});

// specs/0275 — acentos ignorados e "taxa dos demais bairros".
describe('specs/0275', () => {
  it('REQ-3: acha a zona sem diferenciar acento', () => {
    expect(findDeliveryFeeZone([{ neighborhood: 'Parquelândia', feeCents: 900 }], 'parquelandia')?.feeCents).toBe(900);
    expect(findDeliveryFeeZone([{ neighborhood: 'Aldeota', feeCents: 1500 }], 'Aldêota')?.feeCents).toBe(1500);
  });

  it('AC-1: bairro fora da tabela usa a taxa dos demais bairros; o da tabela continua com o próprio valor', () => {
    const restaurant = { deliveryFeeZones: zones, deliveryFeeOtherNeighborhoodsCents: 1200 };
    expect(resolveNeighborhoodFeeCents(restaurant, 'Aldeota')).toBe(1200);
    expect(resolveNeighborhoodFeeCents(restaurant, 'Centro')).toBe(500);
  });

  it('AC-2: sem taxa dos demais bairros (ou bairro vazio) não há taxa', () => {
    expect(resolveNeighborhoodFeeCents({ deliveryFeeZones: zones }, 'Aldeota')).toBeUndefined();
    expect(resolveNeighborhoodFeeCents({ deliveryFeeZones: zones, deliveryFeeOtherNeighborhoodsCents: null }, 'Aldeota')).toBeUndefined();
    expect(resolveNeighborhoodFeeCents({ deliveryFeeZones: zones, deliveryFeeOtherNeighborhoodsCents: 1200 }, '  ')).toBeUndefined();
  });

  it('taxa dos demais bairros pode ser grátis (0)', () => {
    expect(resolveNeighborhoodFeeCents({ deliveryFeeZones: zones, deliveryFeeOtherNeighborhoodsCents: 0 }, 'Aldeota')).toBe(0);
  });
});
