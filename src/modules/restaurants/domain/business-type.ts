/** specs/0039-onboarding-primeiro-acesso REQ-8/ADR-0039-03 — tipos fixos nesta v1, sem tela de
 * administração; mais tipos exigem alteração de código (nova entrada aqui +
 * `default-catalogs-by-business-type.ts` + `default-welcome-message.ts`, e espelhado no web:
 * `shared/api/signup.ts` + `LandingPage.tsx`).
 *
 * Pedido explícito do usuário (10/11/2026) — "marmitaria" acrescentado, 7º tipo.
 * Pedido explícito do usuário (27/11/2026) — "restaurante" acrescentado, 8º tipo (cardápio somado de
 * pizzaria + hamburgueria + pastelaria + lanches em geral). */
export const BUSINESS_TYPES = [
  'pizzaria',
  'hamburgueria',
  'pastelaria',
  'comida_japonesa',
  // specs/0332 (18/12/2026) — "Açaí/Sorveteria" separado em dois ramos, cada um com o seu cardápio. Lojas antigas
  // continuam gravadas como `acai_sorveteria` (ver `LEGACY_BUSINESS_TYPES`).
  'acai',
  'sorveteria',
  'lanches_gerais',
  'marmitaria',
  'restaurante',
  // specs/0334 (18/12/2026) — ramos novos que nascem só com as categorias (sem produtos de exemplo, ainda sem fotos)
  // + Bebidas.
  'doceria',
  'emporio',
  'espetaria',
  'padaria',
  'produtos_naturais',
] as const;

export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** specs/0332 — ramo que não é mais oferecido no cadastro, mas continua gravado em lojas antigas
 * (`Restaurant.category`): o de cada um aponta para os ramos que o substituíram. */
export const LEGACY_BUSINESS_TYPES: Record<string, readonly BusinessType[]> = {
  acai_sorveteria: ['acai', 'sorveteria'],
};
