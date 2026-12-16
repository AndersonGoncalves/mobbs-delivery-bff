import { BUSINESS_TYPES, BusinessType } from './business-type';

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
  acai_sorveteria: '#7B1FA2',
  lanches_gerais: DEFAULT_PRIMARY_COLOR,
  marmitaria: '#5D4037',
  restaurante: '#5D4037',
};

/** Cor primária padrão do ramo; ramo ausente/desconhecido (lojas antigas, seeds) cai no azul padrão. */
export function defaultPrimaryColorFor(businessType: string | undefined | null): string {
  return businessType && (BUSINESS_TYPES as readonly string[]).includes(businessType)
    ? PRIMARY_COLOR_BY_BUSINESS_TYPE[businessType as BusinessType]
    : DEFAULT_PRIMARY_COLOR;
}
