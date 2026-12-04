import { formatBrasiliaDateTime, toBrasiliaIsoString } from './brasilia-date-time';

describe('brasilia-date-time (QA B15/B20)', () => {
  it('formata no horário de Brasília, não no fuso do servidor', () => {
    expect(formatBrasiliaDateTime('2026-12-04T10:30:00.000Z')).toBe('04/12/2026 07:30');
    expect(formatBrasiliaDateTime(new Date('2026-12-04T15:42:11.000Z'), { seconds: true })).toBe('04/12/2026 12:42:11');
  });

  it('virada do dia: 01:10 UTC ainda é o dia anterior em Brasília', () => {
    expect(formatBrasiliaDateTime('2026-12-05T01:10:00.000Z')).toBe('04/12/2026 22:10');
  });

  it('ISO com -03:00: mesmo instante, horário local', () => {
    const iso = toBrasiliaIsoString(new Date('2026-12-04T15:42:11.000Z'));
    expect(iso).toBe('2026-12-04T12:42:11-03:00');
    expect(new Date(iso).toISOString()).toBe('2026-12-04T15:42:11.000Z');
  });
});
