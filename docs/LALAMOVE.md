# Lalamove — como o BFF conversa com a API

Guia técnico da integração (`specs/0307-integracao-lalamove`). Para criar a conta, custo e como
testar, ver [`contas-de-integracao/lalamove.md`](./contas-de-integracao/lalamove.md).

## 1. Visão geral

- Cada restaurante usa a **própria conta Lalamove** (API key + API secret do Partner Portal). A
  corrida é cobrada da carteira dessa conta; o mobbs não intermedia pagamento.
- Despacho **manual, por pedido**, em duas etapas: cotação (preço, distância, veículo) e
  confirmação. Nunca automático.
- Um pedido só tem uma entrega ativa: motoboy próprio, Uber Entregas, 99 Entrega **ou** Lalamove.
  Entrega Lalamove `cancelado`/`sem_motorista` libera o pedido.
- Tudo atrás do switch global `lalamoveIntegrationEnabled` (`platformConfig`). Desligado, o menu
  some, a leitura da config devolve `{ connected: false }` e as ações respondem 403. O webhook
  **não** depende do switch (entregas em andamento continuam atualizando).

Ligar para todos: `npm run activate:lalamove-integration` (ou
`scripts/set-platform-config.ts lalamoveIntegrationEnabled=true`). A tag "Novo" no menu dura 30
dias a partir de `lalamoveIntegrationEnabledAt`, igual à Keeta.

## 2. Código

`src/modules/lalamove-integration/`:

| Arquivo | Papel |
|---|---|
| `infra/lalamove-signer.ts` | Assinatura HMAC-SHA256 e cabeçalhos |
| `infra/lalamove-client.ts` | Chamadas à API v3 (`getCities`, `createQuotation`, `placeOrder`, `getOrder`, `getDriver`, `cancelOrder`, `setWebhook`) e `LalamoveApiError` |
| `infra/geocoding.service.ts` | Endereço → lat/lng pela Geocoding API do Google (`GOOGLE_MAPS_PLACES_API_KEY`) |
| `infra/repositories/lalamove-config.mongoose.repository.ts` | Coleção `lalamoveConfig`; secret cifrado com `encryptField` (`PIX_KEY_ENCRYPTION_KEY`) |
| `domain/services/lalamove-dispatch.service.ts` | `quote`, `dispatch`, `cancel`; cache das cotações em memória |
| `domain/lalamove-status-mapping.ts` | Status da Lalamove → status interno; checagem de exclusividade |
| `domain/lalamove-webhook-verifier.ts` | Conferência da assinatura do webhook |
| `presentation/lalamove-config.controller.ts` | `GET/PUT/DELETE /restaurants/me/lalamove-config`, `GET .../services` |
| `presentation/lalamove-order-actions.controller.ts` | `POST /restaurants/me/orders/:id/lalamove/{quote,dispatch,cancel}` |
| `presentation/lalamove-webhook.controller.ts` | `POST /webhooks/lalamove` |

No pedido: `Order.lalamoveDelivery` (`orderId`, `previousOrderIds`, `quotationId`, `status`,
`serviceType`, `priceTotal`, `currency`, `distance`, `shareLink`, `driver`, `lastEventAt`, ...).

## 3. Autenticação e ambiente

- Ambiente pelo prefixo da chave: `pk_test_` → `https://rest.sandbox.lalamove.com`; `pk_prod_` →
  `https://rest.lalamove.com`. Outro prefixo é recusado ao salvar.
- Cada requisição: `Authorization: hmac <key>:<timestamp ms>:<assinatura>`, `Market: BR`,
  `Request-ID` (UUID). Assinatura = HMAC-SHA256 em hex do texto
  `"<timestamp>\r\n<MÉTODO>\r\n<path>\r\n\r\n<corpo>"`.
- `LALAMOVE_ALLOW_PRODUCTION=false` recusa chave `pk_prod` ao salvar. **Usar em homologação**
  (no `.env` do servidor de hml), para ninguém despachar corrida real de lá. Sem a variável, a
  produção é permitida.

## 4. Salvar a configuração (`PUT /restaurants/me/lalamove-config`)

1. Valida o prefixo da chave (e `LALAMOVE_ALLOW_PRODUCTION`).
2. Secret vazio ao editar mantém o salvo.
3. Testa as credenciais com `GET /v3/cities` (credencial recusada → 422, nada é salvo).
4. Geocodifica o endereço de coleta (vazio = endereço do restaurante).
5. Procura a cidade do restaurante na lista (sem acento/caixa). Fora da lista **salva com
   aviso** (`cityServed: false`).
6. Escolhe o veículo: o informado (precisa existir na cidade) ou o primeiro da cidade.
7. Registra o webhook (`PATCH /v3/webhook`) com `BFF_PUBLIC_BASE_URL + /webhooks/lalamove`. Falha não
   impede salvar: `webhookRegistered: false` e a tela mostra a URL para colar no portal.

O secret nunca volta numa resposta.

## 5. Despacho

- `quote`: geocodifica o endereço do pedido, chama `POST /v3/quotations` com coleta + entrega e
  guarda a cotação em memória (por pedido) com validade de 5 minutos.
- `dispatch(quotationId)`: se a cotação venceu, é de outro pedido, não está no cache (BFF
  reiniciou) ou a Lalamove responde `ERR_INVALID_QUOTATION_ID`, cota de novo e responde
  **409 `{ code: 'QUOTATION_EXPIRED', quote }`**. A web mostra o preço novo e pede outra
  confirmação. Senão, `POST /v3/orders` com os `stopId`s e telefones E.164, e grava `solicitado`.
- `cancel`: `DELETE /v3/orders/{id}`. A Lalamove recusa depois de 5 minutos do motorista aceito;
  a recusa vira 422 com a mensagem em português e o pedido não muda.
- Erros da Lalamove (endereço fora da área, saldo, credencial) viram 422 com texto em português
  (`presentation/lalamove-errors.ts`).

## 6. Webhook (`POST /webhooks/lalamove`)

- Corpo vazio (teste de conexão do portal) → 200.
- Acha as configs pelo `apiKey` do corpo e confere a assinatura com o secret de cada uma.
  Assinatura errada → 401. **Suposição (Q-2 da spec):** a assinatura vem no corpo e é calculada
  sobre o trecho `data`; o verificador aceita o trecho bruto e o `JSON.stringify(data)`. Conferir
  no sandbox.
- Eventos:
  - `ORDER_STATUS_CHANGED`: `ASSIGNING_DRIVER` → `solicitado`; `ON_GOING` → `aceito`;
    `PICKED_UP` → `coletado` (pedido vai para "Saiu para entrega"); `COMPLETED` → `entregue`
    (pedido vai para "Entregue"); `CANCELED` → `cancelado`; `REJECTED`/`EXPIRED` →
    `sem_motorista`. As transições usam `markOutForDeliveryViaExternalCourier`/
    `markDeliveredViaExternalCourier` (atômicas, iguais às da Uber).
  - `DRIVER_ASSIGNED`: busca o motorista (`GET /v3/orders/{id}/drivers/{driverId}`) e guarda nome e
    placa.
  - `ORDER_REPLACED`: o id antigo vai para `previousOrderIds` e o novo passa a valer.
- Aviso mais antigo que `lastEventAt` é descartado (fora de ordem/repetido).
- Pedido desconhecido ou erro interno respondem **200**: a Lalamove desliga a URL depois de muitas
  falhas.

## 7. Pendente

- Roteiro manual no sandbox em hml (cotação, despacho, avisos, cancelamento) — `specs/0307` T019.
- Confirmar no sandbox o formato da assinatura do webhook (Q-2).
