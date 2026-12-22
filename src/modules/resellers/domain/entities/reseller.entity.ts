/**
 * specs/0189-painel-revenda REQ-1 — revendedor externo, dono de prospects/clientes próprios.
 * Não é um `PlatformAdmin` (lista estática `PLATFORM_ADMIN_EMAILS`) nem um `RestaurantOperator`
 * (vínculo com UM restaurante) — ator próprio, cadastrado pelo administrador da plataforma.
 */
export interface IReseller {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** Código de indicação de 6 caracteres, único (`?revenda=<code>` em `/gratis`). */
  code: string;
  isActive: boolean;
  createdAt: Date;
  /** Pedido explícito do usuário (follow-up) — dados bancários pro recebimento da comissão,
   * cadastrados pelo próprio revendedor (sem precisar chamar o financeiro no WhatsApp). Só a
   * chave Pix nesta v1 — o jeito mais simples/direto de pagar que o próprio sistema já usa em
   * todo o resto (`Order.pixKey` do restaurante, mesmo padrão). */
  pixKey?: string;
  /** specs/0205-comissao-revendedor REQ-17 — aceite do contrato de parceria/comissão, gravado no
   * cadastro (`POST /reseller/signup`). Sempre preenchido pra revendedor novo (REQ-18 valida no
   * servidor); ausente só em registros criados antes desta spec existir. */
  contractAcceptedAt?: Date;
  /** specs/0309 REQ-1 — contato de atendimento que o restaurante vê quando o suporte é deste revendedor. */
  supportContact?: IResellerSupportContact;
  /** specs/0309 REQ-2 — aceite do aditivo "Revendedor com suporte" (data e versão do texto). */
  supportAddendumAcceptedAt?: Date;
  supportAddendumVersion?: string;
  /** specs/0361 REQ-1 — uid da conta Firebase que fez o cadastro (`POST /reseller/signup`). Essa conta entra na própria
   * revenda mesmo com senha e e-mail ainda não confirmado; qualquer outra conta com o mesmo e-mail precisa confirmá-lo. */
  signupUid?: string;
  /** specs/0361 REQ-19 — autocadastro nasce `pendente` até o admin aprovar em Plataforma → Revendedores. Ausente =
   * `aprovado` (revendedores que já existiam antes desta spec e os criados pelo próprio admin). */
  approvalStatus?: ResellerApprovalStatus;
  approvalDecidedAt?: Date;
  /** E-mail do admin que aprovou ou recusou. */
  approvalDecidedBy?: string;
}

/** specs/0361 REQ-19. */
export type ResellerApprovalStatus = 'pendente' | 'aprovado' | 'recusado';

/** specs/0361 REQ-19 — sem o campo (cadastro antigo ou feito pelo admin) = aprovado. */
export function resellerApprovalStatus(reseller: Pick<IReseller, 'approvalStatus'>): ResellerApprovalStatus {
  return reseller.approvalStatus ?? 'aprovado';
}

/** specs/0309 REQ-1. */
export interface IResellerSupportContact {
  whatsapp: string;
  email?: string;
  businessHours: string;
}
