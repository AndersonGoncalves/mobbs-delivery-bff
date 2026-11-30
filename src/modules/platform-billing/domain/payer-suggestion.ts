import type { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';

export interface PayerSuggestion {
  legalName: string;
  document: string;
  email: string;
  phone: string;
  address: { street: string; number: string; neighborhood: string; city: string; state: string; zipCode: string };
}

/** `Restaurant.phone` é gravado com o "55" do país na frente; o formulário do pagador quer DDD + número. */
function withoutCountryCode(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
}

/**
 * specs/0175 T060 — pedido do usuário (30/11/2026): o formulário "Dados do pagador" abria em branco,
 * com o dono digitando de novo o que já está no perfil. Sugestão (todos os campos editáveis na tela)
 * a partir do cadastro do restaurante + e-mail de quem está logado; o que não existir vem vazio.
 */
export function buildPayerSuggestion(restaurant: Pick<IRestaurant, 'name' | 'document' | 'phone' | 'address'> | null, userEmail: string | undefined): PayerSuggestion {
  const address = restaurant?.address;
  return {
    legalName: restaurant?.name ?? '',
    document: (restaurant?.document ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase(),
    email: userEmail ?? '',
    phone: restaurant?.phone ? withoutCountryCode(restaurant.phone) : '',
    address: {
      street: address?.street ?? '',
      number: address?.number ?? '',
      neighborhood: address?.neighborhood ?? '',
      city: address?.city ?? '',
      state: address?.state ?? '',
      zipCode: (address?.zipCode ?? '').replace(/\D/g, ''),
    },
  };
}
