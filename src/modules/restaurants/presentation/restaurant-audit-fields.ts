import { AuditFieldSpec } from '../../audit-log/domain/audit-recorder';
import { IAuditChange } from '../../audit-log/domain/entities/audit-event.entity';
import { IBusinessHours, IScheduledOrdersSettings } from '../domain/entities/restaurant.entity';
import { normalizeScheduledOrders } from '../domain/scheduled-orders';

/**
 * specs/0241 — rótulos em português dos campos do restaurante para o registro de atividades ("antes → depois").
 * Campo fora deste mapa aparece com o nome técnico (nunca some do registro).
 */
/** specs/0306 REQ-3 — mesmos textos das telas (formas de pagamento, `orders.controller.ts` `PAYMENT_METHOD_LABELS`). */
const PAYMENT_METHOD_VALUES: Record<string, string> = {
  pix: 'Pix', cash: 'Dinheiro', creditCard: 'Cartão de crédito', debitCard: 'Cartão de débito', creditCardOnline: 'Cartão online',
};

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
  deliveryFeeMode: {
    label: 'Modo da taxa de entrega',
    values: { free: 'Sem taxa de entrega (grátis)', fixed: 'Valor fixo', byNeighborhood: 'Tabela por bairro' },
  },
  deliveryFeeZones: 'Taxas por bairro',
  deliveryFeeOtherNeighborhoodsCents: 'Taxa dos demais bairros',
  shareMessage: 'Mensagem de compartilhamento',
  welcomeMessage: 'Mensagem de boas-vindas',
  welcomeCardColor: 'Cor do card de boas-vindas',
  pixKey: 'Chave Pix',
  pixKeyType: {
    label: 'Tipo da chave Pix',
    values: { telefone: 'Telefone', cpf: 'CPF', cnpj: 'CNPJ', email: 'E-mail', aleatoria: 'Chave aleatória' },
  },
  pixBeneficiaryName: 'Beneficiário do Pix',
  banners: 'Banners do app',
  allowCustomerCancelOrder: 'Cliente pode cancelar pedido',
  instagramUrl: 'Instagram',
  facebookUrl: 'Facebook',
  cashRegisterMode: { label: 'Abertura do caixa', values: { manual: 'Abrir manualmente', automatic: 'Abrir automaticamente' } },
  cashRegisterAutoCloseMode: { label: 'Fechamento do caixa', values: { manual: 'Fechar manualmente', automatic: 'Fechar automaticamente' } },
  cashRegisterAutoCloseTime: 'Horário de fechamento do caixa',
  cashRegisterDefaultOpeningBalance: { label: 'Fundo de troco da abertura automática', format: 'money' },
  cashRegisterBlockOpenTables: 'Não permitir fechar o caixa com mesa, balcão ou comanda aberta',
  customerBlockingEnabled: 'Bloqueio de clientes',
  driveThruEnabled: 'Drive-Thru',
  kanbanShowClosedColumns: 'Colunas Entregue e Cancelado no quadro de pedidos',
  kanbanAutoCollapseAwaiting: 'Coluna Aguardando confirmação automática no quadro de pedidos',
  selfServicePaymentFlow: { label: 'Como o cliente paga o self-service', values: { counter: 'Pesa e paga no caixa (Balcão)', table: 'Pesa, come e paga na saída com comanda' } },
  selfServiceTableMode: { label: 'Atendimento nas mesas', values: { 'comandas-only': 'Só comandas', 'tables-and-comandas': 'Mesas e comandas' } },
  tableServicePanelSide: { label: 'Lado do painel no Atendimento de mesas', values: { right: 'Direita', left: 'Esquerda' } },
  scaleType: { label: 'Tipo de balança', values: { connected: 'Ligada no computador do caixa', label: 'Imprime etiqueta' } },
  scaleLabelContent: { label: 'Etiqueta da balança traz', values: { weight: 'Peso', price: 'Valor' } },
  scaleLabelProductCodeDigits: 'Dígitos do código na etiqueta',
  selfServiceComandaMin: 'Comandas a partir do número',
  selfServiceComandaMax: 'Comandas até o número',
  selfServiceComandaSpendingLimit: 'Limite de consumo por comanda',
  autoPrintEnabled: 'Impressão automática',
  autoPrintIntervalSeconds: 'Impressão automática: intervalo (s)',
  autoPrintMaxAgeMinutes: 'Impressão automática: idade máxima (min)',
  totemEnabled: 'Autoatendimento (totem)',
  totemPaymentMethods: { label: 'Formas de pagamento do totem', values: PAYMENT_METHOD_VALUES },
  deliveryTimeMinMinutes: 'Tempo de entrega mínimo (min)',
  deliveryTimeMaxMinutes: 'Tempo de entrega máximo (min)',
  pickupTimeMinMinutes: 'Tempo de retirada mínimo (min)',
  pickupTimeMaxMinutes: 'Tempo de retirada máximo (min)',
  acceptedPaymentMethods: { label: 'Formas de pagamento aceitas', values: PAYMENT_METHOD_VALUES },
  autoConfirmPaymentMethods: { label: 'Formas que confirmam o pedido sozinhas', values: PAYMENT_METHOD_VALUES },
  orderTypes: { label: 'Modalidades (entrega/retirada)', values: { delivery: 'Entrega', pickup: 'Retirada' } },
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

const SCHEDULED_ORDERS_LABELS: Record<keyof IScheduledOrdersSettings, string> = {
  enabled: 'Pedidos agendados',
  mode: 'Pedidos agendados: como funciona',
  minAdvanceMinutes: 'Pedidos agendados: antecedência mínima (min)',
  maxDaysAhead: 'Pedidos agendados: dias à frente',
  slotIntervalMinutes: 'Pedidos agendados: intervalo entre horários (min)',
  allowWhenClosed: 'Pedidos agendados: aceitar com a loja fechada',
  printTiming: 'Pedidos agendados: quando imprimir',
  printMinutesBefore: 'Pedidos agendados: imprimir quanto tempo antes (min)',
};

const SCHEDULED_ORDERS_VALUES: Partial<Record<keyof IScheduledOrdersSettings, Record<string, string>>> = {
  enabled: { true: 'Ligado', false: 'Desligado' },
  allowWhenClosed: { true: 'Sim', false: 'Não' },
  mode: { optional: 'O cliente escolhe: o quanto antes ou agendado', required: 'Só pedidos agendados' },
  printTiming: { onConfirm: 'Na hora em que eu confirmar', onDay: 'No dia do pedido', beforeTime: 'Um tempo antes do horário' },
};

/** specs/0360 REQ-3 — cada campo de "Pedidos agendados" que mudou, com rótulo próprio (não o objeto em JSON). */
export function diffScheduledOrders(
  before: Partial<IScheduledOrdersSettings> | undefined,
  after: IScheduledOrdersSettings,
): IAuditChange[] {
  const previous = normalizeScheduledOrders(before);
  return (Object.keys(SCHEDULED_ORDERS_LABELS) as (keyof IScheduledOrdersSettings)[])
    .filter((field) => previous[field] !== after[field])
    .map((field) => {
      const describe = (value: unknown) => SCHEDULED_ORDERS_VALUES[field]?.[String(value)] ?? String(value);
      return { field: `scheduledOrders.${field}`, label: SCHEDULED_ORDERS_LABELS[field], from: describe(previous[field]), to: describe(after[field]) };
    });
}
