/**
 * specs/0312-gratis-pagina-de-anuncio REQ-5 — boas-vindas mandadas pelo WhatsApp da plataforma ao dono logo depois
 * do autocadastro. Texto aprovado pelo usuário em 14/12/2026: link da loja para os clientes primeiro (sem lembrete de
 * que ela nasce fechada — tirado a pedido do usuário para a mensagem não ficar grande), depois painel, playlist de
 * primeiros passos e, embaixo, a Central de Ajuda. Ajuste de 15/12/2026 (pedido do usuário): cada link numa linha
 * própria, abaixo do título, com uma linha em branco entre os blocos; "Seu painel administrativo" e "Primeiros passos".
 */
export const SIGNUP_WELCOME_VIDEOS_URL = 'https://www.youtube.com/watch?v=TehB2GI0FFI&list=PLfqH7XcA4sVk';

/** Só o primeiro nome do dono ("João da Silva" → "João"); sem nome, a saudação fica sem ele. */
function firstName(ownerName: string): string {
  return ownerName.trim().split(/\s+/)[0] ?? '';
}

/** `publicAppBaseUrl`: `environment.publicApp.baseUrl` (produção `https://bsdelivery.com.br`, hml o domínio de hml). */
export function buildSignupWelcomeMessage(input: { ownerName: string; restaurantName: string; slug: string; publicAppBaseUrl: string }): string {
  const baseUrl = input.publicAppBaseUrl.replace(/\/+$/, '');
  const name = firstName(input.ownerName);
  const greeting = name ? `Olá, *${name}*! 🎉` : 'Olá! 🎉';
  return [
    `${greeting} Sua loja *${input.restaurantName.trim()}* já está criada na BsDelivery.`,
    '',
    '🛍️ Link da sua loja para os clientes:',
    `${baseUrl}/${input.slug}`,
    '',
    '👉 Seu painel administrativo:',
    `${baseUrl}/painel`,
    '',
    '🎬 Primeiros passos:',
    SIGNUP_WELCOME_VIDEOS_URL,
    '',
    '📚 Central de Ajuda:',
    `${baseUrl}/ajuda`,
    '',
    'Qualquer dúvida, é só responder esta mensagem.',
  ].join('\n');
}
