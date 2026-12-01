# iFood — conectar o recebimento de pedidos

`specs/0090-integracao-ifood` + `specs/0236-ifood-credenciais-da-plataforma`. Não é OAuth
redirect. A BsDelivery tem **um app centralizado** no iFood ("BsDelivery", homologado em
01/12/2026) — o `clientId`/`clientSecret` dele ficam no `.env` do servidor e valem para todas as
lojas. Cada restaurante informa só o **Merchant ID** (id da loja no iFood).

## 1. No iFood (feito pelo restaurante, fora do mobbs)

1. O restaurante acessa o [Portal do Parceiro](https://portal.ifood.com.br/) e copia o
   **Merchant ID** da loja.
2. Autoriza o app **BsDelivery** a acessar a loja (permissão de aplicativos no Portal do
   Parceiro).

## 2. Conectar na retaguarda (dono/gerente)

1. Abra **Integrações → iFood** em `https://bsdelivery.com.br/painel`.
2. Preencha o **Merchant ID** e salve.
3. A tela passa a mostrar "Conectado" — o BFF já passa a buscar pedidos novos desse restaurante
   no próximo ciclo de polling (até 30s).

Se o servidor estiver sem `IFOOD_CLIENT_ID`/`IFOOD_CLIENT_SECRET`, o vínculo é recusado com uma
mensagem ("ainda não está disponível na plataforma").

**Exceção (painel da plataforma):** o administrador pode gravar Client ID/Secret próprios num
restaurante (ex.: app de teste). Eles têm precedência sobre os da plataforma
(`resolveIFoodCredentials`) e nunca voltam numa resposta de API. Restaurantes antigos com
credenciais próprias continuam funcionando; ao revincular pela retaguarda, passam para o app da
plataforma.

## 3. Como funciona o recebimento (sem configuração adicional)

- O BFF faz **polling** (não webhook — a API pública do iFood não oferece webhook pra pedidos)
  a cada ~30s, por restaurante conectado (`IFoodPollingWorker`, `main.ts`).
- Pedido novo no iFood aparece na lista de pedidos da retaguarda com o badge **iFood**,
  igual aos pedidos do canal próprio — mesmo fluxo de confirmar/preparar/entregar.
- Confirmar ou cancelar um pedido de origem iFood na retaguarda também confirma/cancela no
  iFood (`OrdersController.tryConfirmOrderViaIFood`/`tryCancelOrderViaIFood`) — falha nessa
  chamada é só logada, nunca bloqueia a ação local.
- Nenhuma notificação de WhatsApp automática é enviada pra pedido de origem iFood (REQ-8) — o
  cliente do iFood não é necessariamente capturado como `Customer` com telefone, e o iFood já
  notifica por conta própria.

## 4. Variáveis de ambiente

```dotenv
IFOOD_BASE_URL=https://merchant-api.ifood.com.br
IFOOD_CLIENT_ID=        # app "BsDelivery" (produção) ou app de teste (hml)
IFOOD_CLIENT_SECRET=
```

Nunca commitar os valores — só no `.env` do servidor (ver `docker-compose.yml`).
Sem `IFOOD_BASE_URL`, o BFF usa o default de produção acima.

## Fora de escopo (v1)

- Sincronização de cardápio — o cardápio no Portal do Parceiro continua gerenciado manualmente.
- Despacho de entregador via a malha logística do próprio iFood.
- Conciliação financeira automática do repasse do iFood.

Ver `specs/0090-integracao-ifood/spec.md` pra lista completa.
