/**
 * specs/0365 REQ-10 — `?at=` das rotas públicas do cardápio: instante (ISO) do dia escolhido pelo cliente para o pedido
 * agendado, usado só para o preço de promoção. Inválido, no passado ou além de 32 dias = agora (`undefined`), sem erro:
 * o cardápio nunca deixa de abrir por causa desse parâmetro.
 */
export function parsePricingAt(value: unknown, now: Date = new Date()): Date | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return undefined;
  const offset = instant.getTime() - now.getTime();
  if (offset < 0 || offset > 32 * 24 * 60 * 60_000) return undefined;
  return instant;
}
