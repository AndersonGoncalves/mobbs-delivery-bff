/**
 * specs/0312 REQ-5 — porta do autocadastro para mandar as boas-vindas ao dono. A implementação decide o canal
 * (hoje o WhatsApp da plataforma) e NUNCA lança: falha nas boas-vindas não pode desfazer nem atrasar o cadastro.
 */
export interface ISignupWelcomeNotifier {
  notify(input: { phone: string; ownerName: string; restaurantName: string; slug: string }): Promise<void>;
}
