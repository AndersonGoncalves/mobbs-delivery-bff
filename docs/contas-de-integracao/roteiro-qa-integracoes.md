# Roteiro pro QA — as integrações

Roteiro pronto pra repassar ao QA, depois do ambiente de homologação (`specs/0215`) estar no ar.
O "porquê" de cada decisão, as pendências e as alternativas descartadas estão em
[`./homologacao-qa.md`](./homologacao-qa.md) — este arquivo é só o **passo a passo final**, sem
a discussão. Pro resto do sistema (cardápio, pedidos, PDV, caixa, estoque, operadores, impressão,
WhatsApp, fiscal funcional, conta do cliente), ver
[`mobbs-delivery-app/docs/process/roteiro-qa-funcionalidades.md`](../../../mobbs-delivery-app/docs/process/roteiro-qa-funcionalidades.md).

> **Revisado em 01/12/2026**, depois da homologação interna (`publicar-hml/CHECKLIST-HOMOLOGACAO.md`, itens 1–39):
> iFood homologado pelo próprio iFood e com credenciais do app no servidor (o restaurante informa só o Merchant ID,
> `specs/0236`); 99Food com uma loja de teste por restaurante; Pix confirmado pelo pagamento entrando no caixa na hora
> (`specs/0213` T013); falha de estorno automático avisada no card (`specs/0226` T020).

Convenção: ⬜ **Antes de liberar (você)** = passo que só você faz, uma vez, antes de chamar o QA.
📋 **Roteiro do QA** = o que ele segue sozinho, na ordem.

> **Decisão de 24/11/2026 (`specs/0226`):** os pagamentos **dos pedidos** (Pix automático e cartão
> online) passam a ser **só pelo Mercado Pago** (+ chave Pix manual do restaurante). O **Asaas** fica
> só com a mensalidade da plataforma e **não é testado pelo QA**. Restaurante **com** Mercado Pago
> vinculado: o Pix é gerado lá e o pedido confirma sozinho. **Sem** vínculo: Pix pela chave manual,
> confirmado pelo operador ("Pix recebido").

---

## 1. Asaas — não testar

O Asaas não é mais usado nos pagamentos dos pedidos (decisão de 24/11/2026). A tela
**Integrações → Asaas** não deve ser usada; se ainda aparecer na retaguarda de homologação, ignore.

---

## 2. Mercado Pago (Pix automático e cartão de crédito online)

✅ **Antes de liberar (você):** feito em 26/11/2026 (`specs/0215` T021) — aplicação própria
"BsDelivery Homologacao", contas de teste e menu ligado (`./mercado-pago-hml-producao.md` §1-§2).
Mandar ao QA o usuário/senha da **"Cliente teste"** e da **"Cliente teste 2"** (compradoras) + o
cartão de teste. Os restaurantes já vêm vinculados, cada um com a sua conta ("Pizzaria teste",
"Hamburgueria teste", "Pastelaria teste"); só mande uma dessas se ele for testar o
Desvincular/Vincular daquele restaurante.

📋 **Roteiro do QA:**
1. Abra uma **janela anônima** (Ctrl+Shift+N) e entre na retaguarda de homologação
   (`https://hml.bsdelivery.com.br/painel`). A janela anônima evita que o vínculo use alguma conta
   Mercado Pago sua que esteja logada no navegador.
2. **Integrações → Mercado Pago → "Vincular com Mercado Pago"**. Na aba que abrir:
   - país **Brasil**;
   - login com o **usuário** da conta de teste **daquele restaurante** ("Pizzaria teste",
     "Hamburgueria teste" ou "Pastelaria teste" — `TESTUSER…`, não é CPF nem e-mail) e a senha
     dela. Nunca a mesma conta em dois restaurantes; se pedir código, use os **6 últimos dígitos do User ID** dela;
   - **Autorizar**. Você volta para a retaguarda com "Conta vinculada com sucesso"; feche a aba e
     clique em **"Atualizar vínculo"** na aba original.
3. **Configurações → Formas de pagamento** → marque **"PIX"** e **"Cartão de Crédito Online"** e
   salve (não é o "Cartão de Crédito" comum, que é maquininha).

**Pix automático:**

4. No app do cliente, entre com uma conta de cliente cujo **nome comece com `APRO`** (ex. "APRO
   Teste"; altere em Perfil se precisar). No sandbox do Mercado Pago, esse nome faz o Pix ser
   **pago sozinho** em alguns segundos — não existe como pagar um Pix de teste pelo app do banco.
5. Faça um pedido com **Pix**. Confira: aparecem o QR Code e o copia e cola, e na retaguarda o card
   mostra **"Pix automático — Mercado Pago"**.
6. Em até ~30 s (sem clicar em nada): o pagamento vira **pago** no app e na retaguarda, chega o
   WhatsApp de "Pix confirmado" (se o WhatsApp do restaurante estiver conectado), e o log mostra
   `[webhook] POST /webhooks/mercadopago → 200`. Se em Formas de pagamento o PIX estiver com
   **"confirma pedido automaticamente"** marcado, o pedido também passa sozinho para "Confirmado"
   (senão, o operador confirma). O Pix entra no caixa **na confirmação** — inclusive quando quem confirma é o
   próprio pagamento: a entrada aparece no caixa na mesma hora, sem precisar abrir a tela do caixa.
7. **Pix não pago:** com um cliente de **outro nome** (que não comece com `APRO`), faça um pedido com
   Pix — ele fica aguardando pagamento. Cancele o pedido: a cobrança é cancelada no Mercado Pago.
8. **Estorno:** cancele um pedido com Pix **já pago** (passo 6) — o pagamento fica "estornado".
9. O código Pix que chega no WhatsApp do cliente tem que ser **o mesmo** que o app mostra.
10. O botão **"Pix recebido"** continua no card como reserva — não precisa usar no Pix automático.

**Cartão de crédito online:**

11. No app do cliente, faça um pedido com **Cartão de Crédito Online**; no checkout do Mercado Pago,
    escolha **"Entrar com a minha conta"** e entre com a **Cliente teste** (ou **Cliente teste 2**) —
    como visitante ("Cartão" sem conta) o Mercado Pago recusa com "uma das partes é de teste". Pague
    com o Mastercard de teste `5480 8328 0103 3311`, CVV `123`, validade `11/30`, CPF
    `12345678909` e **titular `APRO`** (aprovado).
12. Confirme: pedido muda pra "pago" sozinho e o aviso aparece nos logs
    (`[webhook] POST /webhooks/mercadopago → 200`).
13. Teste também **cartão recusado**: mesmo cartão com **titular `FUND`** (saldo insuficiente) ou
    `OTHE` (erro geral) — o pedido não deve ser aprovado. Se sair do checkout sem pagar, o botão
    **"Pagar agora"** no acompanhamento do pedido reabre o pagamento.
14. Teste **cancelamento de pedido pago com cartão**. **Limitação conhecida do sandbox (não é bug):** com as
    contas de teste, o Mercado Pago recusa o estorno de cartão pela API (`401 Unauthorized use of live
    credentials`). O que conferir: o pedido é cancelado normalmente e o card mostra o aviso vermelho **"O estorno
    de R$ … não foi feito automaticamente. Devolva ao cliente pelo painel do Mercado Pago…"**, com a linha
    "Pagamento: Cartão online — estorno pendente"; o botão **"Já devolvi"** tira o aviso. O estorno de **Pix**
    pago funciona normalmente (passo 8).

**Confira com atenção (novo ou corrigido em 24/11/2026, `specs/0226` — primeira vez testado com
pagamento de verdade no sandbox):**
- Pix: confirmação **sem clique** do operador, e **uma vez só** (um WhatsApp de "Pix confirmado",
  não dois);
- Pix: restaurante **sem chave Pix manual**, só com o Mercado Pago, também tem que oferecer Pix;
- o valor cobrado no Mercado Pago tem que ser o **total do pedido**, com taxa de entrega e descontos;
- se o **estorno** automático falhar (cartão no sandbox), o card tem que **avisar** — nunca falhar em silêncio;
- o checkout de cartão **não** pode oferecer Pix nem boleto.

---

## 3. iFood

✅ **Antes de liberar (você):** feito em 01/12/2026. O app de teste do iFood fica configurado **no servidor**
(`IFOOD_CLIENT_ID`/`IFOOD_CLIENT_SECRET` do `.env` de hml, `specs/0236`); o restaurante informa **só o Merchant ID**.
A **pizzaria** já está vinculada à loja de teste (`4fce20c8-d631-4bea-ab81-6d451dbb69a7`). O pedido de teste só é
gerado pelo seu login no portal iFood Developer (**Test orders**) — combine com o QA quem gera.

📋 **Roteiro do QA** (na **pizzaria**):
1. Em **Integrações → iFood**, confirme "Integração com o iFood conectada (4fce20c8-…)". Teste **Desvincular** e
   conectar de novo informando só o **Merchant ID** `4fce20c8-d631-4bea-ab81-6d451dbb69a7` (não há mais Client
   ID/Secret na tela do restaurante).
2. Peça o pedido de teste (ou gere em **Test orders**, se tiver acesso). Ele aparece em **Pedidos do app** em até
   ~30 s, com a etiqueta "iFood", como "Aguardando confirmação" e pagamento já **pago** (o iFood cobra o cliente).
3. **Confirme** pela retaguarda — reflete no iFood como confirmado.
4. **Iniciar preparo → Saiu para entrega**: o iFood recebe "pronto" e, em entrega própria, "despachado". O sandbox
   do iFood costuma **concluir o pedido sozinho** logo depois; o sistema leva o pedido para **"Entregue"** sozinho
   (sem clicar).
5. Num segundo pedido, **Cancelar**: o diálogo mostra os **motivos do iFood** (obrigatório escolher um). O
   cancelamento é aceito pelo iFood.
6. **Limitações conhecidas (não são bug):** pedido de cancelamento feito pelo **cliente** no iFood (aviso amarelo no
   card com "Aceitar"/"Recusar") e cancelamento feito **do lado do iFood** não dão para simular no portal de teste —
   só aparecem com pedido real. A hamburgueria e a pastelaria não têm loja de teste do iFood.

---

## 4. 99Food

✅ **Antes de liberar (você):** feito em 30/11 e 01/12/2026. Cada restaurante tem a **sua loja de teste** na 99,
vinculada pelo link de autorização (Integrações → 99Food): `bsdelivery-hml-pizzaria`, `bsdelivery-hml-pastelaria` e a
da hamburgueria. O pedido de teste é gerado pela **"Ferramenta de pedido de teste"** do seu portal de desenvolvedor
da 99 — combine com o QA quem gera.

📋 **Roteiro do QA:**
1. Em **Integrações → 99Food**, confirme que o restaurante aparece vinculado. Teste **Desvincular** (o vínculo
   volta a ser feito pelo link de autorização — peça para refazer, se precisar).
2. Peça o pedido de teste para a loja do restaurante. Ele chega pelo webhook com a etiqueta "99Food", pagamento
   **pago** e valores em reais (ex. R$ 192,99, nunca R$ 19.299,00).
3. **Confirme em até 5 minutos** — a 99Food cancela automaticamente depois disso. Teste também o **cancelamento**.
4. **99 Entrega:** em Integrações → 99Food, **"Ativar 99 Entrega"** (e "Desvincular" do 99 Entrega). Num pedido
   99Food em **"Em preparo"**, use **"Despachar via 99 Entrega"**: a **cotação** funciona (valor da entrega);
   coleta e entrega precisam ser na **mesma cidade** (senão a 99 responde "não atende esse trajeto").
5. **Limitação conhecida do sandbox (não é bug):** depois da cotação, a 99 **recusa criar a entrega** com o código
   12051 ("A 99 recusou criar a entrega…") em qualquer variação — validar só em produção. O botão "Despachar via 99
   Entrega" só aparece em pedido de origem 99Food.

---

## 5. Fiscal (FocusNFe)

⬜ **Antes de liberar:** nenhuma ação sua.

📋 **Roteiro do QA:**
1. Cadastre-se em [focusnfe.com.br](https://focusnfe.com.br/) com CNPJ e certificado digital A1
   próprios.
2. No painel, vá em **"Painel API" → "Tokens"** e copie o **token de homologação** (não o de
   produção).
3. Em **Integrações → Fiscal** na retaguarda, conecte com `environment: 'homologacao'` + esse
   token + o CNPJ cadastrado.
4. Entregue um pedido de teste — a emissão de NFCe deve disparar automaticamente nesse status.
5. Confira o resultado (autorizada/rejeitada) direto no card do pedido.
6. **Atenção redobrada aqui** — é a única integração nunca testada de ponta a ponta com
   homologação real. Reporte qualquer erro, mesmo que pareça "estranho" ou fora do script normal
   de teste.
7. Teste também um cenário de rejeição proposital (ex.: CFOP inválido, se der pra forçar) pra ver
   se o sistema trata o erro sem travar o pedido.

---

## 6. Uber Entregas

⬜ **Antes de liberar:** nenhuma ação sua.

📋 **Roteiro do QA:**
1. Cadastre-se em [developer.uber.com](https://developer.uber.com/) com uma conta de negócio
   (não precisa de CNAE de tecnologia).
2. Crie um app de teste — anote `client_id`/`client_secret`/`customer_id`.
3. Em **Integrações → Uber Entregas** na retaguarda, preencha essas credenciais + o CEP de
   origem das entregas.
4. **Copie a URL de webhook** mostrada na tela (com token embutido) e cole na configuração de
   webhook do seu app, no painel Uber — sem isso o status não atualiza sozinho.
5. Monte um pedido, avance até "em preparo" sem motoboy próprio, clique **"Despachar via Uber
   Entregas"**.
6. Confirme que o status do chip no card do pedido avança sozinho (entrega simulada pelo "Robo Courier", nenhum
   motoboy real sai, nenhuma cobrança real acontece): solicitado → entregador aceitou → **pedido coletado** → a
   caminho → entregue. O pedido vai **sozinho para "Saiu para entrega"** na coleta e para **"Entregue"** no fim, e a
   venda entra no caixa. Cada etapa gera **uma** mensagem de WhatsApp (nunca repetida).
7. **Limitação conhecida pra reportar, não é bug:** não existe cancelamento manual de uma
   entrega já despachada — o status é 100% dirigido por webhook.

---

## Checklist rápido do que você precisa fazer ANTES de chamar o QA

- [x] Mercado Pago: aplicação, contas de teste e vínculo dos 3 restaurantes (26/11/2026). Falta só mandar ao QA
      usuário/senha da "Cliente teste" (e da "Cliente teste 2", se ele precisar) + cartão de teste
      (`./mercado-pago-hml-producao.md` §2)
- [x] iFood: app de teste no `.env` do servidor de hml e pizzaria vinculada (01/12/2026). **Não** há mais
      `clientId`/`clientSecret` para mandar ao QA — só o Merchant ID (está no roteiro)
- [ ] iFood e 99Food: combinar com o QA quem gera os pedidos de teste (os dois portais ficam no seu login)
- [x] 99Food: loja de teste vinculada em cada restaurante (30/11 e 01/12/2026)
- [ ] Verificar se iFood/99Food Developer Portal permitem convidar colaborador (resolveria os pedidos de teste)
- [ ] **Não** ligar o menu do Asaas na homologação (`asaasIntegrationEnabled` fica desligado)
- [ ] Ligar o servidor de hml antes de cada rodada (`publicar-hml/README.md`)
