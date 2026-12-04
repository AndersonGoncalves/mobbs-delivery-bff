import { withFiscalRejectionHistory } from './fiscal-rejection-history';

const now = new Date('2026-12-04T15:00:00.000Z');

describe('withFiscalRejectionHistory (specs/0249 REQ-77, QA S77)', () => {
  it('primeira rejeição entra no histórico', () => {
    const result = withFiscalRejectionHistory(undefined, { status: 'rejeitado', rejectedReason: 'Rejeição 704' }, now);
    expect(result.rejections).toEqual([{ reason: 'Rejeição 704', at: now.toISOString() }]);
  });

  it('reemissão (pendente → emitido) mantém a rejeição anterior', () => {
    const rejected = withFiscalRejectionHistory(undefined, { status: 'rejeitado', rejectedReason: 'Rejeição 704' }, now);
    const pending = withFiscalRejectionHistory(rejected, { status: 'pendente' }, now);
    const emitted = withFiscalRejectionHistory(pending, { status: 'emitido', ref: 'o-1', number: '12', series: '1' }, now);

    expect(emitted).toEqual({ status: 'emitido', ref: 'o-1', number: '12', series: '1', rejections: [{ reason: 'Rejeição 704', at: now.toISOString() }] });
  });

  it('nova rejeição depois de reemitir é acrescentada, mesmo com o mesmo motivo', () => {
    const first = withFiscalRejectionHistory(undefined, { status: 'rejeitado', rejectedReason: 'Rejeição 704' }, now);
    const pending = withFiscalRejectionHistory(first, { status: 'pendente' }, now);
    const later = new Date('2026-12-04T15:10:00.000Z');
    const second = withFiscalRejectionHistory(pending, { status: 'rejeitado', rejectedReason: 'Rejeição 704' }, later);

    expect(second.rejections).toEqual([
      { reason: 'Rejeição 704', at: now.toISOString() },
      { reason: 'Rejeição 704', at: later.toISOString() },
    ]);
  });

  it('o mesmo aviso de rejeição repetido (sem nova tentativa) não duplica', () => {
    const first = withFiscalRejectionHistory(undefined, { status: 'rejeitado', rejectedReason: 'Rejeição 704' }, now);
    const repeated = withFiscalRejectionHistory(first, { status: 'rejeitado', rejectedReason: 'Rejeição 704' }, now);
    expect(repeated.rejections).toHaveLength(1);
  });

  it('o histórico vem sempre do que está salvo, nunca do chamador', () => {
    const result = withFiscalRejectionHistory(undefined, { status: 'cancelado', rejections: [{ reason: 'forjado', at: 'x' }] }, now);
    expect(result).toEqual({ status: 'cancelado' });
  });

  it('rejeição sem motivo usa um texto padrão', () => {
    const result = withFiscalRejectionHistory(undefined, { status: 'rejeitado' }, now);
    expect(result.rejections).toEqual([{ reason: 'Documento rejeitado', at: now.toISOString() }]);
  });
});
