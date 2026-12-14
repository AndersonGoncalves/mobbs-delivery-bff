# Rappi — como o BFF conversa com a API

Guia técnico da integração (`specs/0308-integracao-rappi`). Situação em 14/12/2026: **código pronto
e escondido pelo switch**; nada testado com a Rappi de verdade, porque a BsDelivery ainda não é
integradora aprovada (sem credencial, sem ambiente DEV).

## 1. Visão geral

- **Credencial única da plataforma** (`RAPPI_CLIENT_ID`/`RAPPI_CLIENT_SECRET`): a Rappi usa um par
  para todas as lojas. O restaurante só informa o **Store ID** em Integrações → Rappi.
- Pedidos chegam pelo **webhook** `NEW_ORDER` (canal principal) e por um **polling de
  contingência** (≥ 45 s). O dedupe por `rappiOrderId` garante um pedido só.
- O operador confirma, avança e cancela pelo painel; o BFF avisa a Rappi (`take`, `reject`,
  `ready-for-pickup`).
- O switch `rappiIntegrationEnabled` trava **tudo** (menu, vínculo, webhook, polling) — diferente
  do iFood/99Food, porque a credencial é da plataforma (plan.md ADR-3).

## 2. Cadastro como integradora (pendente)

A credencial M2M é criada por um *Technical Account Manager* (TAM) da Rappi. O caminho para
iniciar o cadastro no Brasil não está na documentação pública (`spec.md` Q-1). Levar ao TAM as
questões Q-2 a Q-11 da spec (família de endpoints, token, vínculo da loja, janela de aceite,
cancelamento após aceite, modo manual/automático, unidade dos valores, `marketplace`, secret do
webhook, homologação).

## 3. Variáveis

| Variável | Produção | Homologação |
|---|---|---|
| `RAPPI_LEGACY_BASE_URL` | `https://services.rappi.com.br` | `https://microservices.dev.rappi.com` |
| `RAPPI_API_BASE_URL` | `https://api.rappi.com.br` | `https://api.dev.rappi.com` |
| `RAPPI_CLIENT_ID` / `RAPPI_CLIENT_SECRET` | credencial de produção | credencial DEV |
| `RAPPI_WEBHOOK_SECRET` | saída do `rappi:register-webhook` | idem, no ambiente DEV |
| `RAPPI_POLLING_INTERVAL_MS` | `60000` (piso de 45000) | idem |

Sem `RAPPI_CLIENT_ID`/`RAPPI_CLIENT_SECRET`, vincular responde "Integração com a Rappi ainda não
configurada nesta instância" e o polling não roda.

## 4. Código

`src/modules/rappi-integration/`:

| Arquivo | Papel |
|---|---|
| `infra/rappi-client.ts` | HTTP (`fetch`); `RAPPI_PATHS` concentra os caminhos (trocar de família da Q-2 num lugar só); header `x-authorization: Bearer` |
| `infra/rappi-auth.service.ts` | Token em memória, renovado a 90% da validade ou num `401`; um login por vez |
| `domain/rappi-order-mapper.ts` | `order_detail` → pedido interno (defensivo; `rappiAmount` é o único lugar da unidade de valor, Q-8) |
| `domain/rappi-signature.ts` | `Rappi-Signature: t=..,sign=HMAC-SHA256(secret, "t.<corpo bruto>")` |
| `domain/rappi-status-mapping.ts` | Eventos → status; 6 motivos de recusa |
| `domain/rappi-order-ingest.service.ts` | Cria o pedido (switch, loja, dedupe, cliente avulso) |
| `domain/rappi-polling-worker.ts` | Pedidos novos + enviados (10 min) + histórico de pedidos abertos (cancelamento) |
| `domain/rappi-store-binding.service.ts` | Vínculo por Store ID (valida em `stores-pa`, aceita `rappiId` ou `integrationId`), entra/sai dos webhooks |
| `presentation/rappi-onboarding.controller.ts` | `PUT/DELETE /restaurants/me/rappi/store` |
| `presentation/rappi-webhook.controller.ts` | `POST /webhooks/rappi?event=<EVENTO>` |

Também: `OrdersController` (`tryConfirmOrderViaRappi`, `tryRejectOrderViaRappi`,
`tryMarkReadyViaRappi`), painel de suporte (`PUT/DELETE /platform/restaurants/:id/integrations/rappi`),
WhatsApp pula pedidos `rappi`, caixa usa "Rappi (online)".

## 5. Fluxos

- **Pedido novo:** webhook `NEW_ORDER` → assinatura (inválida = 401) → ingest. Erro interno
  responde 200 (o polling cobre).
- **Confirmar:** `take` (até 3 tentativas; `400` não repete).
- **Cancelar antes do aceite:** a tela exige um dos 6 motivos → `reject` com o `cancel_type`.
- **Cancelar depois do aceite:** só local; a resposta traz `rappiWarning: 'cancel-after-take'` e a
  tela avisa antes (a Rappi não tem cancelamento pela loja depois do `take`, Q-6).
- **Pronto ("Saiu para entrega"/"Pronto para retirada"):** `ready-for-pickup` uma vez por pedido
  (`rappiReadyNotifiedAt`); `400` = a Rappi já fez a transição (modo automático, Q-7).
- **Rappi cancelou** (`ORDER_EVENT_CANCEL` ou histórico no polling): pedido "cancelado" com
  "Cancelado na Rappi (<evento>)", sem chamar a Rappi de volta.
- **`ORDER_OTHER_EVENT`:** `hand_to_domiciliary` → "Saiu para entrega"; `close_order` → "Entregue".
- **`PING`:** `{ status: "OK" }` se a loja está vinculada e o switch ligado; senão `NOT_OK`.

## 6. Colocar no ar

1. Credenciais no `.env` do servidor (tabela acima).
2. `npm run rappi:register-webhook` → gravar o `secret` impresso em `RAPPI_WEBHOOK_SECRET` e
   reiniciar o BFF. Se a Rappi devolver um secret por evento (Q-10), o script avisa — ajustar o BFF
   antes.
3. Testar no DEV com o **Simulador** do Integrations Manager (Pedidos > Simulador) e conferir o
   mapper com o payload real.
4. Passar pela Homologação da Rappi, se exigida (inclui "Validar assinatura HMAC").
5. `npm run activate:rappi-integration` quando puder aparecer para os restaurantes.
