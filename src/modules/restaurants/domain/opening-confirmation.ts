import { IRestaurant } from './entities/restaurant.entity';

/**
 * specs/0249 S12 — a loja do autocadastro nasce fechada (`isActive: false`) até o dono confirmar
 * o endereço (salvar o Perfil) e o horário (salvar Horários). Devolve os passos ainda pendentes;
 * lista vazia = pode abrir. Lojas sem `openingConfirmation` (todas as anteriores a esta regra)
 * nunca têm passo pendente.
 */
export function pendingOpeningSteps(restaurant: Pick<IRestaurant, 'openingConfirmation'>): ('address' | 'businessHours')[] {
  const confirmation = restaurant.openingConfirmation;
  if (!confirmation) return [];
  const pending: ('address' | 'businessHours')[] = [];
  if (!confirmation.addressConfirmedAt) pending.push('address');
  if (!confirmation.businessHoursConfirmedAt) pending.push('businessHours');
  return pending;
}

const STEP_LABELS: Record<'address' | 'businessHours', string> = {
  address: 'confirme o endereço (salve a tela Perfil)',
  businessHours: 'confirme o horário de funcionamento (salve a tela Horários)',
};

/** Mensagem do servidor quando alguém tenta abrir a loja com passo pendente. */
export function pendingOpeningMessage(pending: ('address' | 'businessHours')[]): string {
  return `Antes de abrir a loja, ${pending.map((step) => STEP_LABELS[step]).join(' e ')}.`;
}
