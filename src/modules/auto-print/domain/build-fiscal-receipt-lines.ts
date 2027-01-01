import { IOrder, PaymentMethod } from '../../orders/domain/entities/order.entity';
import { countOrderItems, weighedItemDetailLines } from '../../orders/domain/format-order-item-quantity';
import { orderItemLineTotal } from '../../orders/domain/line-total';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { ICustomer } from '../../customers/domain/entities/customer.entity';
import { formatBrasiliaDateTime } from '../../../shared/utils/brasilia-date-time';
import { stripAccents } from '../../../shared/utils/strip-accents';
import { ReceiptLine } from './build-receipt-lines';

function money(value: number): string {
  return `R$${value.toFixed(2).replace('.', ',')}`;
}

/** QA B20 (04/12/2026) — no horário de Brasília (o servidor roda em UTC: saía 3 horas à frente). */
function formatOrderDateTime(iso: string): string {
  return formatBrasiliaDateTime(iso, { seconds: true });
}

/** Chave de acesso da NFCe é impressa em 11 grupos de 4 dígitos, convenção padrão do DANFCE
 * oficial — mais fácil de conferir manualmente contra o QR code do que uma string corrida de 44
 * dígitos. */
function formatAccessKey(key: string): string {
  return key.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

/** Pedido explícito do usuário (16/11/2026) — duas colunas dentro da largura de 48 colunas da
 * impressora (`rótulo` à esquerda, `valor` empurrado pra ponta direita), usado nas linhas de
 * total/quantidade e na seção "Forma de pagamento". Nunca deixa menos de 1 espaço entre as duas
 * colunas, mesmo se `left`+`right` ultrapassar 48 caracteres (texto variável, ex. rótulo de forma
 * de pagamento mais longo — nesse caso a linha só fica mais larga que o ideal, nunca quebra). */
function twoColumn(left: string, right: string, width = 48): string {
  const gap = Math.max(1, width - left.length - right.length);
  return `${left}${' '.repeat(gap)}${right}`;
}

/** XX.XXX.XXX/XXXX-XX — máscara padrão de CNPJ (14 dígitos), aplicada aqui porque o XML devolve
 * só os dígitos crus (`<CNPJ>07456684000180</CNPJ>`). */
function formatCnpj(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 14) return raw;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

/** XXX.XXX.XXX-XX — máscara padrão de CPF (11 dígitos), pra seção "CONSUMIDOR" quando o cliente
 * tem documento cadastrado (`Customer.document`); CNPJ (14 dígitos) usa `formatCnpj`. */
function formatDocument(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 14) return formatCnpj(digits);
  if (digits.length !== 11) return raw;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

/** XXXXX-XXX — máscara padrão de CEP (8 dígitos), mesmo motivo de `formatCnpj` (XML devolve cru). */
function formatCep(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 8) return raw;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

/** (XX) XXXXX-XXXX (celular, 11 dígitos) ou (XX) XXXX-XXXX (fixo, 10 dígitos) — `<fone>` do XML
 * vem só com DDD + número, sem o "55" do país (diferente do padrão E.164 usado em
 * `normalizePhoneNumber` em outros módulos). */
function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return raw;
}

/** Pedido explícito do usuário (17/11/2026) — valor em dinheiro do ajuste manual de mesa/balcão
 * (`order.tableAdjustment`), igual `tableAdjustmentAmount` em `OrderPrintArea.tsx`
 * (mobbs-delivery-web) — percentual calculado sobre subtotal + taxa de serviço + couvert, fixo usa
 * o valor cru. Só existe pra pedidos de mesa/balcão, nunca delivery/retirada. */
function tableAdjustmentAmount(order: IOrder): number {
  if (!order.tableAdjustment) return 0;
  const base = order.subtotal + (order.serviceChargeAmount ?? 0) + (order.coverCharge ?? 0);
  return order.tableAdjustment.mode === 'percent' ? (base * order.tableAdjustment.value) / 100 : order.tableAdjustment.value;
}

/** Pedido explícito do usuário (16/11/2026) — rótulos no mesmo estilo da FocusNFe (ex.
 * "Pagamento Instantâneo (PIX)"), diferentes dos rótulos do ticket normal (`build-receipt-lines.ts`
 * tem os seus próprios, mais informais — "Cartao de Credito Maquininha" etc.). */
const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Dinheiro',
  pix: 'Pagamento Instantaneo (PIX)',
  creditCard: 'Cartao de Credito',
  creditCardOnline: 'Cartao de Credito (pago online)',
  debitCard: 'Cartao de Debito',
};

/**
 * Pedido explícito do usuário (16/11/2026) — cupom fiscal simplificado, impresso automaticamente
 * pela bridge junto do ticket do pedido (`ReceiptLine[]`, mesmo mecanismo de `buildReceiptLines`,
 * fila separada). Não é o DANFE completo (HTML hospedado pela FocusNFe, `Order.fiscal.
 * documentUrl`) — a bridge só imprime texto ESC/POS, nunca renderiza página web. Em vez disso,
 * reproduz a estrutura de um DANFCE simplificado real (cabeçalho do emitente, itens, totais,
 * forma de pagamento, identificação da nota, protocolo, chave de acesso, QR code de consulta),
 * validada campo a campo contra uma emissão real em produção (pedido #181, 16/11/2026).
 *
 * Só chamado quando `order.fiscal?.status === 'emitido'` (ver `findPendingFiscalPrint`) — os
 * campos de `IOrderFiscal` usados aqui só existem nesse caso. `customer` é opcional/pode ser
 * `null` — nunca enviamos CPF/CNPJ do cliente pra FocusNFe (a nota em si sempre sai anônima,
 * `FiscalEmissionService.buildEmitInput` nunca popula `cpf_destinatario`), então a seção
 * "CONSUMIDOR" aqui é só informativa no papel, nunca reflete o documento fiscal oficial.
 */
export function buildFiscalReceiptLines(order: IOrder, restaurant: IRestaurant, customer: ICustomer | null): ReceiptLine[] {
  const fiscal = order.fiscal!;
  const itemCount = countOrderItems(order.items);
  const lines: ReceiptLine[] = [];

  // Pedido explícito do usuário (16/11/2026) — cabeçalho inteiro vem do XML da nota (dados reais
  // do emitente cadastrados no painel da FocusNFe), nunca do nosso `Restaurant`/`FiscalConfig` —
  // os dois podem divergir do que foi cadastrado de fato pra emissão fiscal. Nome/CNPJ caem no
  // fallback de `Restaurant` só se o XML não puder ser lido (nunca existia fallback pros outros
  // campos — IE/endereço/telefone — por isso esses somem juntos nesse caso, sem substituto).
  const emitterName = fiscal.emitterName ?? restaurant.name;
  lines.push({ text: stripAccents(emitterName).toUpperCase(), bold: true });

  const emitterCnpj = fiscal.emitterCnpj ?? restaurant.document;
  if (emitterCnpj) {
    const cnpjLine = `CNPJ: ${formatCnpj(emitterCnpj)}` + (fiscal.emitterIe ? `  IE: ${fiscal.emitterIe}` : '');
    lines.push({ text: cnpjLine });
  }
  const address = fiscal.emitterAddress;
  if (address?.street) {
    lines.push({ text: `${stripAccents(address.street).toUpperCase()}, ${address.number ?? 'S/N'} - ${stripAccents(address.neighborhood ?? '').toUpperCase()}` });
  }
  if (address?.zipCode || fiscal.emitterPhone) {
    const cepPart = address?.zipCode ? `CEP: ${formatCep(address.zipCode)}` : '';
    const phonePart = fiscal.emitterPhone ? `Tel.: ${formatPhone(fiscal.emitterPhone)}` : '';
    lines.push({ text: [cepPart, phonePart].filter(Boolean).join(' - ') });
  }
  if (address?.city) {
    lines.push({ text: `${stripAccents(address.city)} - ${address.state ?? ''}` });
  }
  // Pedido explícito do usuário (16/11/2026) — linha em branco entre o endereço do emitente e o
  // bloco "DANFE NFC-e" (antes vinha tudo colado).
  lines.push({ text: '' });
  lines.push({ text: 'DANFE NFC-e - Documento Auxiliar da', bold: true });
  lines.push({ text: 'Nota Fiscal de Consumidor Eletronica', bold: true });
  // Pedido explícito do usuário (16/11/2026) — texto fixo presente em todo DANFCE real, faltava.
  lines.push({ text: 'Nao permite aproveitamento de credito de ICMS' });
  // Pedido explícito do usuário (16/11/2026) — linha em branco entre o cabeçalho e os itens.
  lines.push({ text: '' });
  lines.push({ text: '', divider: true });

  lines.push({ text: `ITENS (${itemCount})` });
  // Pedido explícito do usuário (16/11/2026) — traço separando o cabeçalho "ITENS" da lista em si.
  lines.push({ text: '', divider: true });
  // Pedido explícito do usuário (17/11/2026) — cada item em duas colunas (descrição à esquerda,
  // valor na ponta direita), mesmo padrão já usado em TOTAL/Forma de pagamento.
  for (const item of order.items) {
    // specs/0379 REQ-8 — item por peso: nome + valor e, embaixo, "0,452 kg x R$59,90/kg".
    const prefix = item.soldByWeight ? '' : `${item.quantity}x `;
    lines.push({ text: twoColumn(`# ${prefix}${stripAccents(item.productName)}`, money(orderItemLineTotal(item))) });
    for (const detail of weighedItemDetailLines(item)) lines.push({ text: `  ${detail}` });
  }
  if (order.deliveryFee > 0) {
    lines.push({ text: twoColumn('# Taxa de entrega', money(order.deliveryFee)) });
  }
  // Pedido explícito do usuário (17/11/2026) — taxa de serviço, couvert e ajuste manual (desconto/
  // acréscimo) de mesa/balcão, condicionados a existirem no pedido — mesmo padrão da "Taxa de
  // entrega" acima. Antes o cupom fiscal só somava `order.items`, então o TOTAL de uma mesa com
  // taxa de serviço saía maior que a soma dos itens impressos, sem nenhuma linha explicando a
  // diferença (achado real, nunca existia pra mesa/balcão, só pro ticket normal em
  // `OrderPrintArea.tsx`).
  if ((order.serviceChargeAmount ?? 0) > 0) {
    lines.push({ text: twoColumn('# Taxa de servico', money(order.serviceChargeAmount!)) });
  }
  if ((order.coverCharge ?? 0) > 0) {
    lines.push({ text: twoColumn('# Couvert', money(order.coverCharge!)) });
  }
  if (order.tableAdjustment) {
    const label = order.tableAdjustment.type === 'discount' ? 'Desconto' : 'Acrescimo';
    const description = order.tableAdjustment.description ? ` (${stripAccents(order.tableAdjustment.description)})` : '';
    lines.push({ text: twoColumn(`# ${label}${description}`, money(tableAdjustmentAmount(order))) });
  }
  lines.push({ text: '', divider: true });
  // Pedido explícito do usuário (16/11/2026) — "Qtd. Total de Itens" e "TOTAL" em duas colunas
  // (rótulo à esquerda, valor na ponta direita), igual o DANFCE real — antes era uma string só.
  lines.push({ text: twoColumn('Qtd. Total de Itens:', String(itemCount)) });
  lines.push({ text: twoColumn('TOTAL:', money(order.total)), bold: true });
  // Pedido explícito do usuário (16/11/2026) — reordenado: TOTAL -> traço -> forma de pagamento ->
  // traço -> tributos -> traço -> NFC-e no..., cada bloco separado pelo próprio traço (antes
  // tributos vinha antes da forma de pagamento, só com 1 traço entre os dois blocos).
  lines.push({ text: '', divider: true });

  // Pedido explícito do usuário (16/11/2026) — forma de pagamento + valor pago + troco, em duas
  // colunas (mesmo padrão do total) — antes era uma string só, nem mostrava "Valor pago".
  lines.push({ text: twoColumn('Forma de pagamento', 'Valor pago') });
  lines.push({ text: twoColumn(`- ${PAYMENT_LABELS[order.paymentMethod]}`, money(order.total)) });
  if (order.paymentMethod === 'cash' && order.cashChangeFor !== undefined) {
    lines.push({ text: `Troco: ${money(Math.max(0, order.cashChangeFor - order.total))}` });
  }
  lines.push({ text: '', divider: true });

  // Pedido explícito do usuário (16/11/2026) — tributos aproximados (Lei 12.741/2012) + split
  // Federal/Estadual + fonte, extraídos do XML da nota (nunca no JSON da FocusNFe) — ver
  // `FocusNfeApiClient.fetchNfceXmlFields`. O split/fonte são texto livre no XML (`<infCpl>`),
  // por isso podem ficar ausentes mesmo com `approxTaxAmount` presente.
  // Pedido explícito do usuário (17/11/2026) — linha em branco acima do bloco de tributos.
  lines.push({ text: '' });
  if (fiscal.approxTaxAmount !== undefined) {
    lines.push({ text: twoColumn('Tributos aprox. (Lei 12.741/2012):', money(fiscal.approxTaxAmount)) });
  }
  // Pedido explícito do usuário (16/11/2026) — Federal e Estadual em duas linhas separadas (cada
  // uma em 2 colunas), em vez de uma linha só concatenando os dois valores.
  if (fiscal.approxTaxFederal !== undefined && fiscal.approxTaxState !== undefined) {
    lines.push({ text: twoColumn('Trib. Federal aprox:', money(fiscal.approxTaxFederal)) });
    lines.push({ text: twoColumn('Trib. Estadual aprox:', money(fiscal.approxTaxState)) });
  }
  if (fiscal.approxTaxSource) {
    lines.push({ text: `Fonte: ${stripAccents(fiscal.approxTaxSource)}` });
  }
  // Pedido explícito do usuário (17/11/2026) — linha em branco abaixo do bloco de tributos.
  lines.push({ text: '' });
  lines.push({ text: '', divider: true });

  lines.push({ text: `NFC-e no ${fiscal.number ?? '-'} Serie ${fiscal.series ?? '-'}` });
  lines.push({ text: `Emissao: ${formatOrderDateTime(fiscal.emittedAt ?? order.createdAt)} - Via Consumidor` });
  // Pedido explícito do usuário (16/11/2026) — traço no lugar da linha em branco que vinha aqui.
  lines.push({ text: '', divider: true });
  // Pedido explícito do usuário (16/11/2026) — linha em branco antes de "Consulte pela Chave...".
  lines.push({ text: '' });

  // Pedido explícito do usuário (16/11/2026) — bloco inteiro centralizado (consulta + chave de
  // acesso), igual o DANFCE real — ordem já invertida antes (consulta primeiro, chave depois).
  lines.push({ text: 'Consulte pela Chave de Acesso em', center: true });
  // Pedido explícito do usuário (16/11/2026) — URL de consulta real do estado do emitente
  // (`url_consulta_nf`, já devolvida pela FocusNFe) em vez da genérica federal fixa; só cai no
  // fallback se a FocusNFe não devolver (nunca aconteceu nos testes reais, mas defesa barata).
  lines.push({ text: fiscal.consultaUrl ?? 'www.nfce.fazenda.gov.br', center: true });
  lines.push({ text: '' });

  if (fiscal.accessKey) {
    lines.push({ text: 'CHAVE DE ACESSO', center: true });
    // Pedido explícito do usuário (16/11/2026) — mesma linha, em negrito, fonte B (condensada),
    // centralizada: 44 dígitos + 10 espaços = 54 caracteres, maior que os 48 da fonte normal (por
    // isso quebrava em duas linhas antes) — a fonte B cabe mais caracteres na mesma largura física
    // do papel.
    lines.push({ text: formatAccessKey(fiscal.accessKey), bold: true, small: true, center: true });
    lines.push({ text: '' });
  }
  // Pedido explícito do usuário (16/11/2026) — traço depois do bloco centralizado da chave.
  lines.push({ text: '', divider: true });

  // Pedido explícito do usuário (16/11/2026) — seção "CONSUMIDOR": identifica pelo CPF/CNPJ do
  // cliente SÓ quando cadastrado no nosso banco (`Customer.document`) — nunca reflete o que foi
  // enviado à FocusNFe (a nota em si sempre sai anônima, ver docstring da função).
  lines.push({ text: 'CONSUMIDOR' });
  if (customer?.document) {
    lines.push({ text: `CPF: ${formatDocument(customer.document)}` });
    lines.push({ text: stripAccents(customer.name).toUpperCase() });
  } else {
    lines.push({ text: 'CONSUMIDOR NAO IDENTIFICADO' });
  }
  // Pedido explícito do usuário (16/11/2026) — traço depois da identificação do consumidor.
  lines.push({ text: '', divider: true });
  // Pedido explícito do usuário (17/11/2026) — linha em branco acima de "Consulta via Leitor...".
  lines.push({ text: '' });

  lines.push({ text: 'Consulta via Leitor de QR Code', center: true });
  if (fiscal.qrCode) {
    lines.push({ text: '', qr: fiscal.qrCode });
  }
  lines.push({ text: '' });
  // Pedido explícito do usuário (16/11/2026) — protocolo de autorização da SEFAZ (comentário
  // anterior dizia, errado, que a FocusNFe nunca devolvia isso — ver `IOrderFiscal.protocol`),
  // com a data/hora da emissão ao lado (mesmo timestamp já usado em "Emissao:" acima). Achado
  // real: rótulo + protocolo (~15 dígitos) + data completa ultrapassa 48 caracteres mesmo em Fonte
  // A normal — `noWrap` bypassa o fold de 48 colunas da bridge pra manter tudo numa linha só, e
  // `small` (17/11/2026) reduz a fonte (Fonte B condensada) pra essa quantidade de caracteres
  // realmente caber na largura física do papel (bypass sozinho não bastava).
  if (fiscal.protocol) {
    lines.push({ text: `Protocolo de autorizacao: ${fiscal.protocol}  ${formatOrderDateTime(fiscal.emittedAt ?? order.createdAt)}`, noWrap: true, small: true });
  }

  return lines;
}
