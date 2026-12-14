# Contas de integração — conta, custo e como testar

Ajuste explícito do usuário (02/11/2026) — cada integração externa já tinha um guia técnico
("como o código conversa com a API", ver `../IFOOD.md`/`../UBER-DIRECT.md`/`../FOCUSNFE.md`/
`../MERCADO-PAGO.md`/`../99FOOD.md`), mas faltava o guia do outro lado: como criar a conta, quem
paga, se tem sandbox e como validar de ponta a ponta antes de ligar pra uma loja real. Cada
arquivo aqui cobre exatamente isso, pra uma integração:

- [iFood](./ifood.md)
- [Uber Entregas (Uber Direct)](./uber-direct.md)
- [FocusNFe (fiscal)](./focusnfe.md)
- [Mercado Pago](./mercado-pago.md)
  - [Mercado Pago — homologação e produção (estado, passos e pendências)](./mercado-pago-hml-producao.md)
- [99Food](./99food.md)
- [Lalamove](./lalamove.md) — entregador avulso, conta própria do restaurante (`specs/0307`)
- Rappi — ver [`../RAPPI.md`](../RAPPI.md) (`specs/0308`; depende do cadastro da BsDelivery como integradora)
- [Asaas (Pix dos pedidos)](./asaas.md) — **desativado nos pedidos desde 24/11/2026**; o Asaas fica só com a mensalidade da plataforma
- [Inventário de contas e credenciais da homologação](./inventario-homologacao.md) — o que existe, de quem é, onde está a credencial e o que revogar no fim do teste do QA

## Situação em 01/12/2026 (homologação interna — `mobbs-delivery-app/publicar-hml/CHECKLIST-HOMOLOGACAO.md`)

| Integração | Situação |
|---|---|
| Mercado Pago | ✅ testado de ponta a ponta no sandbox (Pix automático, cartão, estornos); Pix automático validado também em **produção**. Limitação: estorno de cartão recusado pela API com contas de teste (falha avisada no card, `specs/0226` T020) |
| iFood | ✅ app **"BsDelivery" homologado pelo iFood** (6/6, relatório em `mobbs-delivery-app/docs/homologacao-ifood.pdf`); credenciais do app no servidor, restaurante informa só o Merchant ID (`specs/0236`) |
| 99Food | ✅ pedidos pelo webhook, confirmar/cancelar, 99 Entrega (ativar, cotação). Limitação do sandbox: criação da entrega recusada (12051) — validar em produção |
| Uber Entregas | ✅ despacho, status pelo webhook, várias lojas na mesma conta |
| FocusNFe (fiscal) | ⏳ ainda não testado de ponta a ponta (precisa de CNPJ e certificado A1) |
| Asaas | ✅ só na mensalidade da plataforma (anual, mensal, atraso, carência, bloqueio, estornos) — não usado nos pedidos |
| Keeta | ⏳ sem sandbox aberto; não testado |
| Lalamove | ⏳ implementada (14/12/2026), escondida pelo switch; roteiro no sandbox pendente |
| Rappi | ⏳ implementada (14/12/2026), escondida pelo switch; sem credencial de integradora ainda |
| E-mail (Amazon SES) | ✅ aviso de login testado em hml; produção aguarda a liberação da AWS |

Roteiro pronto para mandar ao QA: `mobbs-delivery-app/docs/process/roteiro-qa-funcionalidades.md` (o sistema
todo, com as integrações na seção 13); texto da mensagem em
`mobbs-delivery-app/publicar-hml/MENSAGEM-QA.md`.

Pra quem vai preparar o ambiente de homologação pro QA testar as 6 integrações, ver
[Preparar as 6 integrações pro QA](./homologacao-qa.md) — resumo de quem precisa cadastrar o quê
antes, e se o QA consegue se cadastrar sozinho (como um cliente real) ou depende de uma ação sua
primeiro.
