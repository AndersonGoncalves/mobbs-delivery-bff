import { AuditFieldSpec } from '../../audit-log/domain/audit-recorder';
import { IAuditChange } from '../../audit-log/domain/entities/audit-event.entity';
import { IBusinessHours } from '../domain/entities/restaurant.entity';

/**
 * specs/0241 — rótulos em português dos campos do restaurante para o registro de atividades ("antes → depois").
 * Campo fora deste mapa aparece com o nome técnico (nunca some do registro).
 */
export const RESTAURANT_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  name: 'Nome da loja',
  logoUrl: 'Logo',
  primaryColor: 'Cor primária do app',
  onPrimaryColor: 'Cor do texto sobre a cor primária',
  defaultProductImageUrl: 'Imagem padrão de produto',
  address: 'Endereço',
  phone: 'Telefone/WhatsApp',
  document: 'CNPJ',
  minimumOrderValue: { label: 'Pedido mínimo', format: 'money' },
  stockControlEnabled: 'Controle de estoque nas vendas',
  cashbackPercent: { label: 'Cashback', format: 'percent' },
  loyaltyGoalOrders: 'Fidelidade: pedidos para completar o cartão',
  loyaltyRewardValue: { label: 'Fidelidade: valor da recompensa', format: 'money' },
  loyaltyMinOrderValue: { label: 'Fidelidade: valor mínimo do pedido', format: 'money' },
  cashbackProductIds: 'Cashback: produtos participantes',
  cashbackCategoryIds: 'Cashback: categorias participantes',
  loyaltyProductIds: 'Fidelidade: produtos participantes',
  loyaltyCategoryIds: 'Fidelidade: categorias participantes',
  deliveryFeeCents: { label: 'Taxa de entrega fixa', format: 'moneyCents' },
  deliveryFeeMode: 'Modo da taxa de entrega',
  deliveryFeeZones: 'Taxas por bairro',
  deliveryFeeOtherNeighborhoodsCents: 'Taxa dos demais bairros',
  shareMessage: 'Mensagem de compartilhamento',
  welcomeMessage: 'Mensagem de boas-vindas',
  welcomeCardColor: 'Cor do card de boas-vindas',
  pixKey: 'Chave Pix',
  pixKeyType: 'Tipo da chave Pix',
  pixBeneficiaryName: 'Beneficiário do Pix',
  banners: 'Banners do app',
  allowCustomerCancelOrder: 'Cliente pode cancelar pedido',
  instagramUrl: 'Instagram',
  facebookUrl: 'Facebook',
  cashRegisterMode: 'Abertura do caixa',
  cashRegisterAutoCloseMode: 'Fechamento do caixa',
  cashRegisterAutoCloseTime: 'Horário de fechamento do caixa',
  customerBlockingEnabled: 'Bloqueio de clientes',
  driveThruEnabled: 'Drive-Thru',
  autoPrintEnabled: 'Impressão automática',
  autoPrintIntervalSeconds: 'Impressão automática: intervalo (s)',
  autoPrintMaxAgeMinutes: 'Impressão automática: idade máxima (min)',
  totemEnabled: 'Autoatendimento (totem)',
  totemPaymentMethods: 'Formas de pagamento do totem',
  deliveryTimeMinMinutes: 'Tempo de entrega mínimo (min)',
  deliveryTimeMaxMinutes: 'Tempo de entrega máximo (min)',
  pickupTimeMinMinutes: 'Tempo de retirada mínimo (min)',
  pickupTimeMaxMinutes: 'Tempo de retirada máximo (min)',
  acceptedPaymentMethods: 'Formas de pagamento aceitas',
  autoConfirmPaymentMethods: 'Formas que confirmam o pedido sozinhas',
  orderTypes: 'Modalidades (entrega/retirada)',
};

const DAY_LABELS: Record<string, string> = {
  monday: 'Seg', tuesday: 'Ter', wednesday: 'Qua', thursday: 'Qui', friday: 'Sex', saturday: 'Sáb', sunday: 'Dom',
};

/** specs/0241 — horário de funcionamento legível por dia ("Seg 18:00–23:00"), só dos dias que mudaram. */
export function diffBusinessHours(
  before: IBusinessHours[] | undefined,
  after: IBusinessHours[],
): IAuditChange[] {
  const describe = (day: IBusinessHours | undefined) =>
    !day ? '(vazio)' : day.isClosed || !day.openTime || !day.closeTime ? 'Fechado' : `${day.openTime}–${day.closeTime}`;
  return after
    .map((day) => {
      const previous = before?.find((item) => item.dayOfWeek === day.dayOfWeek);
      const from = describe(previous);
      const to = describe(day);
      return from === to ? null : { field: `businessHours.${day.dayOfWeek}`, label: `Horário de ${DAY_LABELS[day.dayOfWeek] ?? day.dayOfWeek}`, from, to };
    })
    .filter((change): change is IAuditChange => change !== null);
}
