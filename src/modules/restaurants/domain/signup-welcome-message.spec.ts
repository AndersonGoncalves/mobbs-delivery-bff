import { buildSignupWelcomeMessage } from './signup-welcome-message';

const BASE = { ownerName: 'João da Silva', restaurantName: 'Pizzaria do João', slug: 'pizzaria-do-joao', publicAppBaseUrl: 'https://bsdelivery.com.br/' };

describe('buildSignupWelcomeMessage (specs/0312 REQ-5)', () => {
  it('mensagem completa na ordem aprovada: loja, painel, playlist e Central de Ajuda', () => {
    expect(buildSignupWelcomeMessage(BASE)).toBe(
      [
        'Olá, *João*! 🎉 Sua loja *Pizzaria do João* já está criada na BsDelivery.',
        '',
        '🛍️ Link da sua loja para os clientes:',
        'https://bsdelivery.com.br/pizzaria-do-joao',
        '',
        '👉 Seu painel administrativo:',
        'https://bsdelivery.com.br/painel',
        '',
        '🎬 Primeiros passos:',
        'https://www.youtube.com/watch?v=TehB2GI0FFI&list=PLfqH7XcA4sVk',
        '',
        '📚 Central de Ajuda:',
        'https://bsdelivery.com.br/ajuda',
        '',
        'Qualquer dúvida, é só responder esta mensagem.',
      ].join('\n'),
    );
  });

  it('usa o domínio do ambiente (hml) nos links da loja, do painel e da ajuda', () => {
    const text = buildSignupWelcomeMessage({ ...BASE, publicAppBaseUrl: 'https://hml.bsdelivery.com.br' });
    expect(text).toContain('https://hml.bsdelivery.com.br/pizzaria-do-joao');
    expect(text).toContain('https://hml.bsdelivery.com.br/painel');
    expect(text).toContain('https://hml.bsdelivery.com.br/ajuda');
  });

  it('sem nome do dono, a saudação fica sem o nome', () => {
    expect(buildSignupWelcomeMessage({ ...BASE, ownerName: '  ' })).toMatch(/^Olá! 🎉 Sua loja \*Pizzaria do João\*/);
  });
});
