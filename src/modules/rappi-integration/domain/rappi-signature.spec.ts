import { computeRappiSignature, parseRappiSignatureHeader, verifyRappiSignature } from './rappi-signature';

describe('verifyRappiSignature (specs/0308-integracao-rappi REQ-4)', () => {
  const SECRET = 'whsec-1';
  const rawBody = '{"order_detail":{"order_id":123},"store":{"internal_id":9}}';

  it('separa t e sign do header', () => {
    expect(parseRappiSignatureHeader('t=1700000000,sign=abc')).toEqual({ timestamp: '1700000000', sign: 'abc' });
    expect(parseRappiSignatureHeader('t=1')).toBeNull();
    expect(parseRappiSignatureHeader(undefined)).toBeNull();
  });

  it('AC-3: assinatura de "<t>.<corpo bruto>" com o secret é aceita', () => {
    const sign = computeRappiSignature(SECRET, '1700000000', rawBody);
    expect(verifyRappiSignature(`t=1700000000,sign=${sign}`, rawBody, SECRET)).toBe(true);
  });

  it('AC-3: corpo alterado, outro secret, header malformado ou secret vazio são recusados', () => {
    const sign = computeRappiSignature(SECRET, '1700000000', rawBody);
    expect(verifyRappiSignature(`t=1700000000,sign=${sign}`, rawBody.replace('123', '124'), SECRET)).toBe(false);
    expect(verifyRappiSignature(`t=1700000000,sign=${sign}`, rawBody, 'outro')).toBe(false);
    expect(verifyRappiSignature(`sign=${sign}`, rawBody, SECRET)).toBe(false);
    expect(verifyRappiSignature(`t=1700000000,sign=${sign}`, rawBody, '')).toBe(false);
  });
});
