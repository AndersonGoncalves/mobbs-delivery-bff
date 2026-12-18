/**
 * specs/0312-gratis-pagina-de-anuncio REQ-5 — boas-vindas mandadas pelo WhatsApp da plataforma ao dono logo depois
 * do autocadastro. Texto aprovado pelo usuário em 14/12/2026: link da loja para os clientes primeiro (sem lembrete de
 * que ela nasce fechada — tirado a pedido do usuário para a mensagem não ficar grande), depois painel, playlist de
 * primeiros passos e, embaixo, a Central de Ajuda. Ajuste de 15/12/2026 (pedido do usuário): cada link numa linha
 * própria, abaixo do título, com uma linha em branco entre os blocos; "Seu painel administrativo" e "Primeiros passos".
 */
// Ajuste do usuário (18/12/2026): link da playlist (não de um vídeo dela) — o vídeo 01 foi trocado no YouTube e o link
// antigo (`watch?v=TehB2GI0FFI…`) quebrou; a playlist mantém o endereço quando os vídeos são trocados.
export const SIGNUP_WELCOME_VIDEOS_URL = 'https://www.youtube.com/playlist?list=PLfqH7XcA4sVk';

/** `publicAppBaseUrl`: `environment.publicApp.baseUrl` (produção `https://bsdelivery.com.br`, hml o domínio de hml). */
// Ajuste do usuário (18/12/2026) — o cadastro não pede mais o nome do dono: a saudação é sempre "Olá! 🎉".
export function buildSignupWelcomeMessage(input: { restaurantName: string; slug: string; publicAppBaseUrl: string }): string {
  const baseUrl = input.publicAppBaseUrl.replace(/\/+$/, '');
  return [
    `Olá! 🎉 Sua loja *${input.restaurantName.trim()}* já está criada na BsDelivery.`,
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
