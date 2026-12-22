import { findSimilarSignups, type SimilarSignupEntry } from './similar-signups';

function entry(id: string, overrides: Partial<SimilarSignupEntry> = {}): SimilarSignupEntry {
  return { id, name: `Loja ${id}`, slug: `loja-${id}`, createdAt: new Date(`2026-12-22T1${id}:00:00Z`), ...overrides };
}

describe('findSimilarSignups (specs/0361 REQ-9)', () => {
  it('AC-17: duas lojas do mesmo IP formam um grupo, em ordem de criação', () => {
    const groups = findSimilarSignups([entry('2', { signupIp: '200.1.2.3' }), entry('1', { signupIp: '200.1.2.3' }), entry('3', { signupIp: '10.0.0.1' })]);
    expect(groups).toEqual([
      { reason: 'ip', value: '200.1.2.3', restaurants: [expect.objectContaining({ id: '1', slug: 'loja-1' }), expect.objectContaining({ id: '2' })] },
    ]);
  });

  it('WhatsApp igual com e sem o nono dígito / 55', () => {
    const groups = findSimilarSignups([entry('1', { phone: '5511999998888' }), entry('2', { phone: '1199998888' })]);
    expect(groups.map((group) => group.reason)).toEqual(['whatsapp']);
  });

  it('domínio de e-mail próprio agrupa; provedores comuns não', () => {
    const groups = findSimilarSignups([
      entry('1', { ownerEmail: 'a@golpe.com' }),
      entry('2', { ownerEmail: 'b@GOLPE.com' }),
      entry('3', { ownerEmail: 'c@gmail.com' }),
      entry('4', { ownerEmail: 'd@gmail.com' }),
      entry('5', { ownerEmail: 'e@hotmail.com' }),
      entry('6', { ownerEmail: 'f@hotmail.com' }),
    ]);
    expect(groups).toEqual([expect.objectContaining({ reason: 'emailDomain', value: 'golpe.com' })]);
  });

  it('navegador idêntico agrupa; IP desconhecido e campos vazios não', () => {
    const groups = findSimilarSignups([
      entry('1', { signupUserAgent: 'UA-X', signupIp: 'desconhecido' }),
      entry('2', { signupUserAgent: 'UA-X', signupIp: 'desconhecido' }),
      entry('3'),
      entry('4'),
    ]);
    expect(groups).toEqual([expect.objectContaining({ reason: 'userAgent', value: 'UA-X' })]);
  });

  it('loja sozinha não gera aviso', () => {
    expect(findSimilarSignups([entry('1', { signupIp: '1.1.1.1', phone: '11999998888' })])).toEqual([]);
  });
});
