import { parsePricingAt } from './parse-pricing-at';

describe('parsePricingAt (specs/0365 REQ-10)', () => {
  const now = new Date('2026-12-21T23:00:00.000Z');

  it('instante futuro dentro de 32 dias vale', () => {
    expect(parsePricingAt('2026-12-22T15:00:00.000Z', now)).toEqual(new Date('2026-12-22T15:00:00.000Z'));
  });

  it.each([undefined, '', 'amanhã', 123, '2026-12-20T15:00:00.000Z', '2027-02-01T15:00:00.000Z'])('%p = agora (undefined)', (value) => {
    expect(parsePricingAt(value, now)).toBeUndefined();
  });
});
