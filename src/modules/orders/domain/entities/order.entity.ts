export type OrderType = 'delivery' | 'pickup' | 'table';

/** `creditCardOnline` — specs/0101 REQ-9/specs/0170: pagamento com cartão cobrado online pelo
 * app (gateway real, Asaas ou Mercado Pago), distinto de `creditCard` (cartão combinado,
 * cobrado fora da plataforma na entrega/maquininha).
 * Pedido explícito do usuário — `bankTransfer` removido de todo o app (nunca foi usado de
 * verdade, sem pagamento real por trás). */
export type PaymentMethod = 'creditCard' | 'creditCardOnline' | 'debitCard' | 'pix' | 'cash';

export type OrderStatus = 'aguardandoConfirmacao' | 'confirmado' | 'emPreparo' | 'saiuParaEntrega' | 'entregue' | 'cancelado';

// specs/0226 REQ-B13 — `cancelado`: pedido cancelado com o Pix ainda não pago.
export type PaymentStatus = 'pendente' | 'aprovado' | 'recusado' | 'estornado' | 'cancelado';

/**
 * docs/architecture/data-model.md §OrderItemSelection — mesma árvore de `CartItemSelection`
 * (specs/0004-carrinho), mas com nomes e `priceDelta` **congelados** (snapshot). Sem
 * `groupId`/`optionId` (diferente de `CartItemSelection`): não é mais editável depois de criado,
 * então os ids de grupo/opção do cardápio não servem pra nada aqui.
 */
export interface IOrderItemSelection {
  groupName: string;
  optionName: string;
  priceDelta: number;
  nestedSelections?: IOrderItemSelection[];
  /**
   * specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — diferente dos outros
   * campos (nunca aceito do cliente): resolvido pelo próprio BFF em `POST /orders`, casando
   * `groupName`/`optionName` contra o `Product.additionalGroups` atual do `productId` do item
   * (mesmo raciocínio de "sem ids aqui" do comentário da interface — a única correlação possível
   * com o catálogo é por nome, não por id). Usado só pra baixa de estoque (`specs/0041`
   * `linkedProductId`) quando o pedido é entregue; `undefined` = opção sem vínculo, ou o vínculo
   * não pôde ser resolvido (produto/opção renomeado ou removido entre o pedido e a entrega).
   */
  linkedProductId?: string;
  /** specs/0108 — snapshot do adicional de matéria-prima para reserva/devolução. */
  rawMaterialId?: string;
}

/** docs/architecture/data-model.md §OrderItem — cópia congelada de `CartItem` (specs/0004). */
export interface IOrderItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  selections?: IOrderItemSelection[];
  unitPrice: number;
  notes?: string;
  stockReservations?: IOrderItemStockReservation[];
  /** specs/0379 REQ-12 — cópia do produto na venda: item vendido por peso. `quantity` é o peso cobrado em kg
   * (até 3 casas) e `unitPrice` o preço do quilo. Ausente = item por unidade (quantidade inteira). */
  soldByWeight?: boolean;
  /** specs/0379 REQ-12 — unidade comercial do produto na venda (NFC-e usa esta cópia, não o produto atual). */
  unit?: 'UN' | 'KG' | 'L' | 'CX' | 'PC' | 'M';
  /** specs/0379 D8 — peso real da balança quando a cobrança mínima foi aplicada (menor que `quantity`). */
  weighedKg?: number;
  /** specs/0379 D3 — de onde veio o peso: balança, digitado à mão ou etiqueta. */
  weightSource?: 'scale' | 'manual' | 'label';
}

export interface IOrderItemStockReservation {
  resourceType: 'product' | 'rawMaterial';
  resourceId: string;
  unitsPerItem: number;
  quantity: number;
  operationId: string;
}

export interface IOrderStatusHistory {
  status: OrderStatus;
  changedAt: string;
  changedBy?: string;
  /**
   * specs/0008-acompanhamento-vendas REQ-3 — motivo do cancelamento pelo operador da retaguarda;
   * só presente quando `status === 'cancelado'` por essa via (cancelamento pelo próprio cliente,
   * specs/0006 REQ-6, não exige motivo).
   */
  reason?: string;
}

export interface ITableOrderPayment {
  id: string;
  method: PaymentMethod;
  amount: number;
  paidAt: string;
  paidBy: string;
}

export interface ITableOrderAdjustment {
  type: 'discount' | 'surcharge';
  mode: 'fixed' | 'percent';
  value: number;
  /** Pedido explícito do usuário — motivo do ajuste (ex. "quebrou um copo"), opcional, exibido
   * entre parênteses ao lado do valor na tela do PDV. */
  description?: string;
}

/**
 * docs/architecture/data-model.md §Order. `deliveryAddress` aqui é uma **string simplificada**
 * nesta v1 (não o `Address` estruturado de `specs/0011-perfil-cliente`, que ainda não existe —
 * ver `specs/0005-checkout/tasks.md`, nota de implementação) — quando `0011` chegar, revisitar
 * pra usar `IRestaurantAddress`-like shape em vez de string livre.
 */
/** specs/0235 — ver `IOrder.ifoodDispute`. */
export interface IOrderIFoodDispute {
  disputeId: string;
  action?: string;
  message?: string;
  expiresAt?: string;
  timeoutAction?: string;
  acceptReasons?: string[];
  status: 'pending' | 'accepted' | 'rejected' | 'settled';
  respondedAt?: string;
}

export interface IOrder {
  id: string;
  orderNumber: number;
  trackingToken: string;
  idempotencyKey?: string;
  customerId: string;
  restaurantId: string;
  items: IOrderItem[];
  orderType: OrderType;
  /**
   * specs/0155-app-totem-autoatendimento REQ-14 — distingue um pedido criado pelo totem físico
   * de um pedido comum do app cliente, sem introduzir um `OrderType` novo (ADR do plano:
   * `orderType` continua `'pickup'`, só este campo aditivo marca a origem). Ausente = app
   * cliente (comportamento de todo pedido já existente antes desta spec).
   */
  /**
   * specs/0174-pdv-extensao-chrome-lateral REQ-22 — pedido criado por um operador (PDV web ou
   * extensão Chrome) em nome do cliente selecionado (ou do atendimento anônimo de balcão), nunca
   * pelo próprio operador "virando" cliente. Distinto de `source` ausente (app cliente) e de
   * `'totem'` (autoatendimento sem operador logado).
   *
   * specs/0090-integracao-ifood REQ-3 — `'ifood'` marca um pedido recebido via polling da API do
   * iFood (`IFoodPollingWorker`), nunca criado pelo cliente/operador/totem diretamente.
   *
   * specs/0199-painel-pedidos-por-periodo AC-4 — `'comanda'` marca uma mesa aberta pelo app
   * `mobbs-delivery-comanda` (garçom no tablet), distinto de uma mesa aberta pela retaguarda web
   * (`TableServicePage.tsx`, que grava `source` ausente, igual sempre foi).
   *
   * specs/0122-integracao-99food REQ-4 — `'99food'` marca um pedido recebido via webhook da API
   * do 99Food (`NinetyNineFoodWebhookController`, evento `orderNew`), nunca criado pelo
   * cliente/operador/totem diretamente.
   */
  source?: 'totem' | 'operador-web' | 'operador-extensao' | 'ifood' | 'comanda' | '99food' | 'keeta' | 'rappi';
  /** specs/0174-pdv-extensao-chrome-lateral REQ-22 — id do operador que finalizou a venda, só
   * presente quando `source` é `'operador-web'`/`'operador-extensao'`. Rastreabilidade, nunca usado
   * pra autorização (quem decide o que o operador pode fazer é `req.operatorRole`, resolvido a
   * cada requisição). */
  operatorId?: string;
  deliveryAddress?: string;
  /** specs/0125 — snapshot do motoboy atribuído pela retaguarda, quando houver. */
  deliveryMotoboy?: { id: string; name: string };
  /** specs/0120 — snapshot de mesa/balcão e garçom informativo do pedido de salão. */
  tableId?: string;
  tableName?: string;
  /** specs/0379 REQ-20/REQ-29 — número do cartão de comanda (self-service "paga na saída"); pedido de mesa sem
   * `tableId`, que não é mesa nem balcão. `comandaTable`: mesa onde o cliente sentou, opcional (REQ-30). */
  comandaNumber?: number;
  comandaTable?: string;
  tableWaiter?: { id: string; name: string };
  serviceChargePercent?: number;
  serviceChargeAmount?: number;
  coverCharge?: number;
  tableAdjustment?: ITableOrderAdjustment;
  tablePeopleCount?: number;
  tablePayments?: ITableOrderPayment[];
  tableClosedAt?: string;
  /** specs/0339 REQ-2 — quando a cozinha tocou "Pronto" no KDS numa venda de balcão (o status não muda: a venda
   * já está fechada). Ausente = ainda não preparada. */
  kitchenReadyAt?: string;
  /** specs/0360 REQ-11 — pedido agendado: início da janela escolhida pelo cliente (ISO). Ausente = "o quanto antes". */
  scheduledFor?: string;
  /** specs/0360 REQ-22 — a partir de quando o cupom automático sai (gravado ao confirmar um agendado). Ausente = como
   * hoje (imprime ao confirmar). */
  printReleaseAt?: string;
  /** specs/0360 REQ-23 — a partir de quando o pedido aparece no KDS (e no painel de senhas). Ausente = como hoje. */
  kitchenReleaseAt?: string;
  /**
   * Achado crítico da auditoria pré-produção (31/10/2026) — "Fechar comanda ainda não
   * implementado no app ... vale desenhar a idempotência certa desde o início, não repetir o
   * mesmo problema do lançamento de item" (mesmo achado do `operationId` em `addItem`/
   * `setItemQuantity`). Guarda a `clientRequestId` que fechou este pedido — um retry com a
   * MESMA chave (resposta perdida na rede, ou um segundo toque antes do primeiro voltar)
   * reconhece que já fechou e devolve o mesmo resultado, em vez de 404/409 — nunca cobra em
   * duplicidade. Ver `TableOrderService.closeOrder`/`OrderMongooseRepository.closeTableOrder`.
   */
  tableCloseClientRequestId?: string;
  tableMergedIntoOrderId?: string;
  notes?: string;
  status: OrderStatus;
  statusHistory: IOrderStatusHistory[];
  subtotal: number;
  deliveryFee: number;
  discount: number;
  total: number;
  /**
   * specs/0022-cupons-desconto REQ-2/REQ-4 — código do cupom aplicado (já normalizado,
   * maiúsculo), quando algum; `Order.discount` acima é o valor calculado a partir dele. Guardado
   * pra rastreabilidade (REQ-6: contagem de uso por cliente, `countByCustomerAndCoupon`) — não
   * referencia `Coupon.id` porque o cupom pode ser editado/desativado depois sem perder o
   * histórico de qual código o pedido usou.
   */
  couponCode?: string;
  /**
   * specs/0131-cashback-app REQ-4/REQ-5 — valor de saldo de cashback resgatado neste pedido
   * (reais), já debitado do saldo do cliente na criação (`CustomerBalanceService.
   * debitRedemption`). `0`/ausente = nenhum resgate. `Order.total` já é líquido deste valor
   * (`total = subtotal + deliveryFee - discount - cashbackUsed`).
   */
  cashbackUsed?: number;
  paymentMethod: PaymentMethod;
  /**
   * specs/0080-troco-pagamento-dinheiro-checkout REQ-2 — só faz sentido com `paymentMethod ===
   * 'cash'`; opcional mesmo nesse caso ("se não precisar, deixe em branco" — sem validação de
   * negócio, é só informativo pro entregador separar o troco).
   */
  cashChangeFor?: number;
  createdAt: string;
  estimatedDeliveryAt?: string;
  /** specs/0139 + specs/0176 — `'printed'` é gravado quando o bridge local confirma ou o
   * operador confirma explicitamente a impressão manual; ausência significa "ainda não impresso" (a fila de
   * impressão automática é calculada ao vivo por `status === 'confirmado'`, sem precisar marcar
   * nada como "pendente" na criação/confirmação do pedido). */
  autoPrintStatus?: 'printed';
  /** Pedido explícito do usuário (16/11/2026) — mesmo padrão de `autoPrintStatus`, campo
   * separado (não dentro de `fiscal`) porque `updateFiscal` substitui `Order.fiscal` por inteiro a
   * cada transição (nunca merge parcial) — guardar aqui evita que uma reemissão apague a marcação
   * de impressão de uma emissão anterior por acidente. Ausente = ainda não impresso (a fila do
   * cupom fiscal, `findPendingFiscalPrint`, é calculada ao vivo por `fiscal.status === 'emitido'`,
   * igual ao ticket normal). */
  fiscalPrintStatus?: 'printed';
  /** specs/0249 S68 (REQ-68) — aviso "PEDIDO #N CANCELADO" já impresso pelo bridge. Só faz sentido em pedido que
   * já tinha saído na impressora (`autoPrintStatus === 'printed'`) e foi cancelado depois; ausente = aviso ainda
   * não impresso (a fila é calculada ao vivo, ver `findPendingCancelNoticePrint`). */
  cancelNoticePrintStatus?: 'printed';
  /**
   * specs/0091-integracao-fiscal-focusnfe REQ-2/REQ-3/REQ-4/REQ-5/REQ-6 — status da emissão do
   * documento fiscal (NFCe/CFe/NFe) via FocusNFe. Ausente = restaurante sem integração fiscal
   * configurada (`FiscalConfig`) OU pedido ainda não atingiu o gatilho de emissão ("entregue") —
   * nunca confundir ausência com "rejeitado". `ref` é o identificador que O PRÓPRIO BFF escolhe
   * ao emitir (usa `Order.id`) e devolve pra FocusNFe via query param `ref` — é o mesmo valor
   * usado depois pra consultar/cancelar o documento.
   */
  fiscal?: IOrderFiscal;
  /**
   * specs/0121-integracao-uber-entregas REQ-2/REQ-3/REQ-4/REQ-6 — entrega avulsa via Uber Direct,
   * despachada manualmente pelo operador (REQ-4, nunca automático). Ausente = pedido sem entrega
   * via Uber (usa motoboy próprio, ou ainda não despachado). Status mapeado do enum bruto da
   * Uber: `pending`→`solicitado`, `pickup`/`pickup_complete`→`aceito`, `dropoff`→`a_caminho`,
   * `delivered`→`entregue`, `canceled`/`returned`→`cancelado`.
   */
  uberDelivery?: IOrderUberDelivery;
  /** specs/0235 REQ-1 — quem entrega o pedido do iFood (`delivery.deliveredBy` do iFood): `IFOOD` =
   * entregador do iFood (só `readyToPickup`); `MERCHANT`/ausente = o restaurante (`readyToPickup` +
   * `dispatch`). Só em pedidos `source === 'ifood'`. */
  ifoodDeliveredBy?: string;
  /** specs/0235 REQ-2/REQ-3/REQ-4 — negociação de cancelamento pedida pelo cliente/iFood
   * (`HANDSHAKE_DISPUTE`), respondida pelo operador na retaguarda. */
  ifoodDispute?: IOrderIFoodDispute;
  /**
   * specs/0122-integracao-99food — id do pedido no sistema da 99Food (inteiro de 64 bits,
   * guardado como string pra não perder precisão — `json-bigint` no webhook). Só presente quando
   * `source === '99food'`; usado por `tryConfirmOrderVia99Food`/`tryCancelOrderVia99Food` pra
   * confirmar/cancelar na API deles. Nunca usar `order.id` (nosso `_id` interno) pra isso — ver
   * nota de risco em `specs/0122-integracao-99food/plan.md` sobre o equivalente do iFood.
   */
  ninetyNineFoodOrderId?: string;
  /**
   * specs/0130-integracao-99-entrega — endereço estruturado do cliente, capturado a partir do
   * `receive_address` do webhook `orderNew` (specs/0122). Só presente em pedidos `source ===
   * '99food'`; existe exclusivamente pra alimentar `dropoff_info` da API de 99 Entrega
   * (`Order.deliveryAddress` é só uma string formatada, insuficiente pro contrato estruturado
   * daquela API). Pode vir ausente/mascarado se o `receive_address` original estiver na variante
   * "Being Processed" da Política de Privacidade da 99Food — nesse caso o despacho de Entrega
   * falha por endereço inválido, sem solução possível do nosso lado (`plan.md`, "Riscos").
   */
  ninetyNineFoodDeliveryAddress?: INinetyNineFoodDeliveryAddress;
  /**
   * specs/0212-integracao-keeta — `orderViewId` do pedido na Keeta (mesmo risco documentado em
   * `ninetyNineFoodOrderId`: nunca usar `order.id` interno pra confirmar/cancelar/marcar pronto
   * na API deles — usar sempre este campo). Só presente quando `source === 'keeta'`.
   */
  keetaOrderViewId?: string;
  /**
   * specs/0308-integracao-rappi — id do pedido na Rappi (sempre string; nunca usar `order.id` nas
   * chamadas à Rappi). Só presente quando `source === 'rappi'`.
   */
  rappiOrderId?: string;
  /** specs/0308 — Store ID da Rappi da loja que recebeu o pedido (a API nova exige no caminho). */
  rappiStoreId?: string;
  /** specs/0308 REQ-8 — quando avisamos a Rappi que o pedido está pronto (no máximo uma vez). */
  rappiReadyNotifiedAt?: string;
  /**
   * specs/0307-integracao-lalamove REQ-4/REQ-5 — entrega avulsa via Lalamove, despachada
   * manualmente pelo operador depois de ver a cotação. Ausente = sem entrega via Lalamove.
   */
  lalamoveDelivery?: IOrderLalamoveDelivery;
  /**
   * specs/0130-integracao-99-entrega REQ-2/REQ-4/REQ-5/REQ-9 — entrega avulsa via 99 Entrega,
   * despachada manualmente pelo operador, só disponível pra pedidos de origem `99food` (a API
   * exige um `order_id` que é o id do pedido no sistema da 99Food — ver `plan.md`, "Resumo da
   * API real"). Ausente = pedido sem entrega via 99 Entrega (usa motoboy próprio, ou ainda não
   * despachado). Status mapeado do `delivery_status` bruto da 99Food: `120 ASSIGNED`/
   * `130 ARRIVED_AT_B`→`aceito`, `140 TAKEN`/`150 ARRIVED_AT_C`→`a_caminho`,
   * `160 FINISH`→`entregue`, `170 CANCEL`/`190 ABORTED`→`cancelado`,
   * `180 REASSIGNED`→`aceito` (reatribuído, ainda ativo).
   */
  entregaDelivery?: IOrderEntregaDelivery;
}

/** specs/0130-integracao-99-entrega — ver `IOrder.ninetyNineFoodDeliveryAddress`. */
export interface INinetyNineFoodDeliveryAddress {
  street: string;
  number?: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
  country: string;
  zipCode: string;
  lat?: number;
  lng?: number;
}

export type EntregaDeliveryStatus = 'solicitado' | 'aceito' | 'a_caminho' | 'entregue' | 'cancelado';

/** specs/0130-integracao-99-entrega — ver `IOrder.entregaDelivery`. */
export interface IOrderEntregaDelivery {
  status: EntregaDeliveryStatus;
  /** Id da entrega no sistema da 99Entrega (distinto do `ninetyNineFoodOrderId`, que é o id do
   * pedido no 99Food) — usado pra consultar/cancelar via `entrega_order_id`. */
  entregaOrderId?: string;
  /** Id da cotação usada pra criar esta entrega — só serve pra uma entrega, nunca reaproveitado. */
  estimateId?: string;
  /** Preço cotado, em centavos. */
  fee?: number;
  trackingLink?: string;
  courierName?: string;
  courierPhone?: string;
}

export type FiscalDocumentStatus = 'pendente' | 'emitido' | 'rejeitado' | 'cancelado';

/** specs/0249 REQ-77 — uma tentativa de emissão rejeitada (motivo da SEFAZ/FocusNFe ou erro técnico). */
export interface IOrderFiscalRejection {
  reason: string;
  /** ISO, mesmo padrão de `emittedAt`. */
  at: string;
}

export interface IOrderFiscal {
  status: FiscalDocumentStatus;
  /** Igual a `Order.id` — ver comentário acima. */
  ref?: string;
  /** Caminho/URL do DANFCe (HTML) devolvido pela FocusNFe quando `status === 'emitido'`. */
  documentUrl?: string;
  /** Motivo da rejeição (SEFAZ) ou mensagem de erro técnico, só quando `status === 'rejeitado'`. */
  rejectedReason?: string;
  /** specs/0249 REQ-77 (QA S77) — histórico das rejeições desta nota, mais antiga primeiro. A reemissão grava o
   * resultado novo por cima de `status`/`rejectedReason`; sem isto a rejeição anterior sumia do relatório. Mantido
   * pelo próprio `updateFiscal` (ver `withFiscalRejectionHistory`), nunca pelos chamadores. */
  rejections?: IOrderFiscalRejection[];
  /** Pedido explícito do usuário (14/11/2026) — gravado quando `status` vira `'emitido'`; a SEFAZ
   * só aceita cancelamento em até 30 minutos a partir deste instante (`FocusNfeApiClient.
   * cancelNfce`) — o front usa pra decidir se mostra "Cancelar nota fiscal" ou não. Nota emitida
   * antes desta spec (sem o campo) nunca mostra o botão — mais seguro que assumir dentro do
   * prazo. */
  emittedAt?: string;
  /** Pedido explícito do usuário (16/11/2026) — dados devolvidos pela FocusNFe quando `status ===
   * 'emitido'`, usados só pra montar o cupom fiscal simplificado impresso automaticamente
   * (`buildFiscalReceiptLines`): chave de acesso (44 dígitos), número/série da NFCe e o conteúdo
   * do QR code de consulta na SEFAZ. */
  accessKey?: string;
  number?: string;
  series?: string;
  qrCode?: string;
  /** Pedido explícito do usuário (16/11/2026) — protocolo de autorização da SEFAZ. Achado real: um
   * comentário anterior aqui dizia que a FocusNFe nunca devolvia isso — **estava errado**,
   * confirmado contra `GET /v2/nfce/{ref}` de uma emissão real em produção (pedido #180): vem
   * pronto no campo `protocolo` do JSON, sem precisar de XML. `FocusNfeApiClient.
   * fetchNfceXmlFields` extrai de `<protNFe><infProt><nProt>` só como reforço, pro caso raro do
   * JSON da emissão síncrona não trazer (nunca testado sem o campo). */
  protocol?: string;
  /** Pedido explícito do usuário (16/11/2026) — extraídos do XML da nota (nunca vêm no JSON da
   * FocusNFe, confirmado contra emissão real em produção, pedido #180): tributos aproximados
   * (Lei 12.741/2012, `<vTotTrib>` dentro de `<ICMSTot>`), e o split Federal/Estadual + fonte do
   * cálculo, só existente como texto livre em `<infAdic><infCpl>` (nunca um elemento de schema
   * fixo — por isso a extração é tolerante e os três podem ficar ausentes mesmo com
   * `approxTaxAmount` presente, se o texto não bater com o padrão esperado). Ausentes quando o
   * download/leitura do XML falha (nunca bloqueia a emissão) — nesse caso o cupom simplificado só
   * sai sem essas linhas. */
  approxTaxAmount?: number;
  approxTaxFederal?: number;
  approxTaxState?: number;
  approxTaxSource?: string;
  /** Pedido explícito do usuário (16/11/2026) — dados do emitente extraídos do XML da nota
   * (`<emit>`/`<enderEmit>`), nunca do nosso `Restaurant`/`FiscalConfig`: o cabeçalho do cupom
   * fiscal simplificado reflete exatamente o que está cadastrado de verdade no painel da
   * FocusNFe (que pode divergir do nosso cadastro). Todos ausentes juntos quando o download/
   * leitura do XML falha — nesse caso o cabeçalho cai no fallback de `Restaurant`. */
  emitterName?: string;
  emitterCnpj?: string;
  emitterIe?: string;
  emitterPhone?: string;
  emitterAddress?: {
    street?: string;
    number?: string;
    neighborhood?: string;
    zipCode?: string;
    city?: string;
    state?: string;
  };
  /** Pedido explícito do usuário (16/11/2026) — "guarde os dois endereços": a URL de consulta
   * genérica da SEFAZ do estado do emitente (`url_consulta_nf`, ex.
   * `www.sefaz.ce.gov.br/nfce/consulta` — já vem pronta da FocusNFe, hoje descartada) e a URL do
   * XML da própria nota (resolvida pro domínio da FocusNFe, mesmo tratamento de `documentUrl`) —
   * trilha de auditoria: dá pra abrir o XML original de uma nota antiga sem reconstruir o caminho. */
  consultaUrl?: string;
  xmlUrl?: string;
}

/** specs/0307-integracao-lalamove — mapeamento: `ASSIGNING_DRIVER`→solicitado, `ON_GOING`→aceito,
 * `PICKED_UP`→coletado, `COMPLETED`→entregue, `CANCELED`→cancelado, `REJECTED`/`EXPIRED`→sem_motorista. */
export type LalamoveDeliveryStatus = 'solicitado' | 'aceito' | 'coletado' | 'entregue' | 'cancelado' | 'sem_motorista';

export interface IOrderLalamoveDelivery {
  status: LalamoveDeliveryStatus;
  /** Id do pedido na Lalamove (muda quando a Lalamove cancela e clona, REQ-7). */
  orderId: string;
  quotationId?: string;
  serviceType?: string;
  /** Preço como a Lalamove devolveu (string), formatado só na web. */
  priceTotal?: string;
  currency?: string;
  /** Distância da cotação, já com a unidade (ex. "3.2 km"). */
  distance?: string;
  shareLink?: string;
  driverId?: string;
  /** Só nome e placa mascarada — telefone e foto não são guardados. */
  driver?: { name?: string; plateNumber?: string };
  /** REQ-7 — instante do último aviso aplicado (ISO); aviso mais antigo é descartado. */
  lastEventAt?: string;
  /** REQ-7 — ids anteriores (cancel-and-clone). */
  previousOrderIds?: string[];
  cancelReason?: string;
}

/** Entrega Lalamove que ainda ocupa o pedido (REQ-4): tudo menos cancelada/sem motorista. */
export function isLalamoveDeliveryActive(delivery: IOrderLalamoveDelivery | undefined): boolean {
  return !!delivery && delivery.status !== 'cancelado' && delivery.status !== 'sem_motorista';
}

/** specs/0121 T015 — `coletado`: o entregador já pegou o pedido (`pickup_complete` da Uber). */
export type UberDeliveryStatus = 'solicitado' | 'aceito' | 'coletado' | 'a_caminho' | 'entregue' | 'cancelado';

export interface IOrderUberDelivery {
  status: UberDeliveryStatus;
  /** Id da entrega na Uber Direct (prefixo `del_`), usado pra resolver o pedido no webhook. */
  deliveryId?: string;
  quoteId?: string;
  trackingUrl?: string;
}

/**
 * docs/architecture/data-model.md §Payment — registro separado do `Order` (usado por
 * `specs/0008-acompanhamento-vendas` mais adiante); o cliente nunca lê isso de volta nesta v1,
 * só o BFF grava pra retaguarda.
 */
/** specs/0226 REQ-A5 — quem cobrou o pagamento (gravado junto com os dados da cobrança no
 * gateway). Ausente = sem gateway (Pix pela chave manual) ou pagamento anterior a este campo —
 * nesses casos estorno/confirmação seguem a regra antiga (pelo vínculo atual do restaurante). */
export type PaymentProvider = 'mercadopago' | 'asaas';

export interface IPayment {
  id: string;
  orderId: string;
  method: PaymentMethod;
  cardBrand?: string;
  status: PaymentStatus;
  amount: number;
  /** specs/0101-integracao-asaas (fase 1) — id da cobrança no Asaas (`pay_...`), quando o Pix
   * foi cobrado via gateway em vez de BR Code local com chave direta. */
  externalReference?: string;
  /** specs/0101-integracao-asaas (fase 1) — copia-e-cola Pix devolvido pelo Asaas na criação da
   * cobrança (`GET /payments/:id/pixQrCode`), persistido porque (diferente do BR Code local,
   * `buildOrderPixCode`, calculado on-demand) só existe depois de uma chamada de API — não dá
   * pra recalcular a cada `GET`. `attachPaymentDetails`/`whatsapp-confirmation-message` preferem
   * este valor sobre `buildOrderPixCode` quando presente. */
  pixPayload?: string;
  /** specs/0170-integracao-mercado-pago — URL de checkout hospedado (`init_point` do Mercado
   * Pago Checkout Pro) pro app abrir numa WebView quando `method === 'creditCardOnline'`.
   * Genérico de propósito (não "mercadoPagoInitPoint"): qualquer gateway futuro baseado em
   * checkout hospedado pode reaproveitar o mesmo campo. */
  checkoutUrl?: string;
  /** specs/0226 REQ-A5 — ver `PaymentProvider`. */
  provider?: PaymentProvider;
  /** specs/0226 T020 (achado na homologação, item 2c) — o estorno AUTOMÁTICO falhou no cancelamento: o dinheiro
   * não voltou ao cliente e o operador precisa devolver pelo painel do gateway. Marcação à parte (o `status`
   * continua `aprovado`) porque o app do cliente só conhece os 4 status — um valor novo quebraria a leitura. */
  refundFailedAt?: string;
  refundFailureReason?: string;
}

/**
 * docs/architecture/data-model.md §SalesSummary — agregado calculado on demand
 * (`specs/0008-acompanhamento-vendas` REQ-4), nunca persistido. `totalRevenue` soma só pedidos
 * `entregue` (receita realizada); `totalOrders` conta todos os pedidos criados no período,
 * independente do status.
 */
export interface ISalesSummary {
  restaurantId: string;
  periodStart: string;
  periodEnd: string;
  totalOrders: number;
  totalRevenue: number;
  tableRevenue: number;
  cancelledOrders: number;
}
