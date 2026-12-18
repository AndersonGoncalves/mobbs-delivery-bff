import { BUSINESS_TYPES, BusinessType, LEGACY_BUSINESS_TYPES } from './business-type';

/** Cor primária padrão da plataforma — gravada no autocadastro dos ramos sem cor própria
 * (ver `PRIMARY_COLOR_BY_BUSINESS_TYPE`). specs/0249 S18 — o checklist de onboarding não conta a
 * cor padrão do ramo como "app personalizado". */
export const DEFAULT_PRIMARY_COLOR = '#3E44E8';

/** specs/0324-cor-primaria-por-ramo REQ-1 — pedido explícito do usuário (16/12/2026): a cor primária
 * nasce pelo ramo escolhido no cadastro. Tons da paleta da tela "App do cliente" do web
 * (`PRIMARY_COLOR_PALETTE`), pra que a cor já apareça marcada quando o dono abrir a tela. */
const PRIMARY_COLOR_BY_BUSINESS_TYPE: Record<BusinessType, string> = {
  pizzaria: '#EB0031',
  hamburgueria: '#F57C00',
  pastelaria: DEFAULT_PRIMARY_COLOR,
  comida_japonesa: '#EB0031',
  // specs/0332 — Açaí mantém o roxo de antes; Sorveteria ganha o rosa da paleta.
  acai: '#7B1FA2',
  sorveteria: '#C2185B',
  lanches_gerais: DEFAULT_PRIMARY_COLOR,
  marmitaria: '#5D4037',
  restaurante: '#5D4037',
  // specs/0334 — tons da mesma paleta.
  doceria: '#C2185B',
  emporio: '#5D4037',
  espetaria: '#EB0031',
  padaria: '#FFA000',
  produtos_naturais: '#2E7D32',
};

/** Cor primária padrão do ramo; ramo ausente/desconhecido (lojas antigas, seeds) cai no azul padrão. */
export function defaultPrimaryColorFor(businessType: string | undefined | null): string {
  if (!businessType) return DEFAULT_PRIMARY_COLOR;
  if ((BUSINESS_TYPES as readonly string[]).includes(businessType)) return PRIMARY_COLOR_BY_BUSINESS_TYPE[businessType as BusinessType];
  // specs/0332 — loja antiga `acai_sorveteria` continua com a cor que nasceu (a do Açaí, primeiro substituto).
  const legacy = LEGACY_BUSINESS_TYPES[businessType];
  return legacy?.[0] ? PRIMARY_COLOR_BY_BUSINESS_TYPE[legacy[0]] : DEFAULT_PRIMARY_COLOR;
}
