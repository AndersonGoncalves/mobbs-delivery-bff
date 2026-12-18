import { BUSINESS_TYPES } from './business-type';
import { buildDefaultWelcomeMessage } from './default-welcome-message';

describe('buildDefaultWelcomeMessage (specs/0094-mensagem-boas-vindas-home REQ-2)', () => {
  it('AC-2: usa o ramo do tipo de negócio escolhido no cadastro', () => {
    expect(buildDefaultWelcomeMessage('pizzaria')).toContain('à nossa pizzaria!');
    expect(buildDefaultWelcomeMessage('pastelaria')).toContain('à nossa pastelaria!');
    expect(buildDefaultWelcomeMessage('restaurante')).toContain('bem-vindo(a) ao nosso restaurante!');
    // specs/0332 AC-2.
    expect(buildDefaultWelcomeMessage('acai')).toContain('à nossa casa de açaí!');
    expect(buildDefaultWelcomeMessage('sorveteria')).toContain('à nossa sorveteria!');
    // specs/0334 AC-3.
    expect(buildDefaultWelcomeMessage('doceria')).toContain('à nossa doceria!');
    expect(buildDefaultWelcomeMessage('emporio')).toContain('ao nosso empório!');
    expect(buildDefaultWelcomeMessage('espetaria')).toContain('à nossa espetaria!');
    expect(buildDefaultWelcomeMessage('padaria')).toContain('à nossa padaria!');
    expect(buildDefaultWelcomeMessage('produtos_naturais')).toContain('à nossa loja de produtos naturais!');
  });

  it('AC-2: a mensagem padrão é a mesma para qualquer ramo, só muda o nome do ramo', () => {
    const pizzaria = buildDefaultWelcomeMessage('pizzaria');
    const lanches = buildDefaultWelcomeMessage('lanches_gerais');
    expect(pizzaria.replace('pizzaria', 'X')).toBe(lanches.replace('lanchonete', 'X'));
  });

  it('gera uma mensagem para todos os tipos, sem placeholder cru', () => {
    for (const type of BUSINESS_TYPES) {
      const message = buildDefaultWelcomeMessage(type);
      expect(message).toMatch(/^Olá, seja bem-vindo\(a\) (à nossa|ao nosso) .+!/);
      expect(message.length).toBeLessThanOrEqual(500);
      expect(message).not.toContain('{');
    }
  });
});
