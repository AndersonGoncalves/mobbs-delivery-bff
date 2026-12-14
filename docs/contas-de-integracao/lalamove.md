# Lalamove — conta, custo e como testar

Guia para quem vai *usar* a integração. Para o código, ver [`../LALAMOVE.md`](../LALAMOVE.md).

## 1. Criar a conta

1. Cada restaurante cria a **própria conta empresarial** no Partner Portal da Lalamove
   (partnerportal.lalamove.com).
2. Em **Developers → API Keys**, gera a chave. Há duas:
   - **Sandbox**: começa com `pk_test`. Corridas simuladas, sem cobrança.
   - **Produção**: começa com `pk_prod`. Precisa de saldo na carteira.
3. Na retaguarda, **Integrações → Lalamove**: cola a API key e o API secret e salva. O sistema
   confere as chaves, escolhe o primeiro veículo da cidade e cadastra o webhook sozinho.

O menu só aparece depois que a plataforma liga o switch `lalamoveIntegrationEnabled`
(`npm run activate:lalamove-integration` no BFF).

## 2. Quem paga o quê

- Sem mensalidade para usar a API.
- Cada corrida é cobrada da **carteira da conta Lalamove do restaurante**, pelo preço mostrado
  na cotação antes de confirmar.
- O mobbs não cobra nem repassa nada da corrida.

## 3. Como testar (sandbox)

1. Em hml, garantir `LALAMOVE_ALLOW_PRODUCTION=false` no `.env` do servidor (recusa chave
   `pk_prod` lá).
2. Ligar o switch em hml (`npm run activate:lalamove-integration` apontando para o Mongo de hml).
3. Conectar a conta com a chave `pk_test` em **Integrações → Lalamove**. Conferir o chip
   "Sandbox" e se apareceu aviso de cidade fora da área.
4. Num pedido de entrega confirmado/em preparo, sem outra entrega ativa: **"Despachar via
   Lalamove"** → conferir preço, distância e veículo → **"Confirmar despacho"**.
5. Esperar mais de 5 minutos com o modal aberto e confirmar: deve aparecer o preço novo e pedir
   outra confirmação.
6. Acompanhar o selo no card (procurando motorista → motorista a caminho → coletado → entregue) e o
   link **"Rastrear entrega"**. No sandbox, os avanços são simulados pelo portal.
7. Testar **"Cancelar entrega Lalamove"** enquanto procura motorista.

Se o selo não mudar sozinho, o webhook não foi registrado: a tela mostra a URL para colar no
portal (Developers → Webhook).

## 4. Limitações conhecidas

- A Lalamove só cancela até 5 minutos depois que o motorista aceitou; depois disso, só pelo
  suporte dela.
- O endereço do pedido é texto livre e é localizado pelo Google; endereço incompleto pode não ser
  encontrado (o operador vê o aviso e não despacha).
- A cotação fica em memória no BFF: se o BFF reiniciar entre a cotação e a confirmação, o sistema
  cota de novo e pede outra confirmação.
