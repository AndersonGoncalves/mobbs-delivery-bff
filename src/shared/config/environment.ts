import * as dotenv from 'dotenv';

dotenv.config({ path: '.env' });

/** Inteiro positivo da variável de ambiente, ou o padrão quando vazia/inválida. */
function positiveIntOr(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const environment = {
  server: {
    port: Number(process.env.SERVER_PORT) || 3001,
    /** specs/0101-integracao-asaas (fase 1) — URL pública do próprio BFF (não `publicApp`, que é
     * a origem do app do cliente), usada pra montar a URL de webhook registrada no Asaas na
     * criação da subconta (`/webhooks/asaas/:restaurantId`). */
    publicBaseUrl: process.env.BFF_PUBLIC_BASE_URL || 'https://api.bsdelivery.com.br',
  },
  db: { url: process.env.DB_URL || 'mongodb://localhost:27017/mobbs-delivery' },
  /** specs/0069 — origem pública do app do cliente (Flutter Web em `<origem>/<slug>`), usada nos links
   * de acompanhamento enviados por WhatsApp. */
  publicApp: { baseUrl: process.env.PUBLIC_APP_BASE_URL || 'https://bsdelivery.com.br' },
  /** specs/0023-portabilidade-dados — SMTP genérico (qualquer provedor), sem SDK específico.
   * Sem essas variáveis configuradas, `NodemailerEmailService.send()` falha em runtime — REQ-5
   * garante que essa falha nunca trava o cliente (fire-and-forget, só logada). */
  email: {
    smtpHost: process.env.SMTP_HOST,
    smtpPort: Number(process.env.SMTP_PORT) || 587,
    smtpUser: process.env.SMTP_USER,
    smtpPass: process.env.SMTP_PASS,
    smtpFrom: process.env.SMTP_FROM,
  },
  /** specs/0036-migracao-imagens-s3 — sem `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` aqui de
   * propósito: credenciais resolvidas pela cadeia padrão do SDK (IAM Role da instância EC2 em
   * produção; `aws configure`/variáveis de ambiente do desenvolvedor em dev local). */
  s3: {
    bucket: process.env.S3_BUCKET_NAME || 'mobbs-delivery-images',
    region: process.env.AWS_REGION || 'us-east-1',
  },
  /** specs/0123-prospeccao-restaurantes-google-maps — sem essa chave, `GooglePlacesService`
   * lança erro claro em runtime (REQ-8), nunca derruba o resto do painel da plataforma. */
  googleMaps: {
    placesApiKey: process.env.GOOGLE_PLACES_API_KEY,
    // specs/0395-prospeccao-sem-custo-google REQ-3/D2 — chamadas à Places API por dia e por mês. A busca com
    // telefone é "Text Search Enterprise" (1.000 grátis/mês): 900 fica dentro da faixa grátis com folga.
    placesDailyLimit: positiveIntOr(process.env.GOOGLE_PLACES_DAILY_LIMIT, 30),
    placesMonthlyLimit: positiveIntOr(process.env.GOOGLE_PLACES_MONTHLY_LIMIT, 900),
  },
  /** specs/0101-integracao-asaas (fase 1, só Pix) — `apiKey` é da conta MÃE/plataforma, usada só
   * pra criar a subconta de cada restaurante (`POST /v3/accounts`); depois disso, toda chamada
   * em nome de um restaurante (criar cliente/cobrança, consultar QR, estornar) usa a própria
   * chave da subconta dele (`Restaurant.asaasApiKey`, devolvida uma única vez na criação), nunca
   * esta. Sem `apiKey` configurada, a criação de subconta falha com erro claro — nenhum
   * restaurante sem Asaas habilitado é afetado (REQ-5 da spec: fluxo manual continua sozinho). */
  asaas: {
    apiKey: process.env.ASAAS_API_KEY,
    baseUrl: process.env.ASAAS_BASE_URL || 'https://api-sandbox.asaas.com/v3',
  },
  /** specs/0170-integracao-mercado-pago — `clientId`/`clientSecret` são da aplicação registrada
   * na plataforma Mercado Pago Developers (não por restaurante — diferente do Asaas, aqui o
   * vínculo é OAuth: cada restaurante autoriza ESTA aplicação e a gente recebe um
   * `access_token`/`refresh_token` DELE, salvos em `Restaurant.mercadoPagoAccessToken`/
   * `mercadoPagoRefreshToken`). `webhookSecret` também é por aplicação (não por restaurante,
   * ver plan.md), usado pra validar a assinatura `x-signature` de `POST /webhooks/mercadopago`.
   * `redirectUri` é a URL de callback da retaguarda (mobbs-delivery-web) que recebe o `code` do
   * OAuth e repassa pro BFF — precisa casar exatamente com a cadastrada na aplicação MP. */
  mercadoPago: {
    clientId: process.env.MERCADOPAGO_CLIENT_ID,
    clientSecret: process.env.MERCADOPAGO_CLIENT_SECRET,
    webhookSecret: process.env.MERCADOPAGO_WEBHOOK_SECRET,
    redirectUri: process.env.MERCADOPAGO_REDIRECT_URI,
    baseUrl: process.env.MERCADOPAGO_BASE_URL || 'https://api.mercadopago.com',
    /** `Access Token` da própria aplicação (painel "Credenciais" do Mercado Pago Developers —
     * não é obtido via OAuth, diferente de `clientId`/`clientSecret`). Usado só pra resolver
     * `GET /v1/payments/{id}` na recepção do webhook (`MercadoPagoWebhookController`), quando
     * ainda não sabemos de qual restaurante é o pagamento — ver plan.md. */
    platformAccessToken: process.env.MERCADOPAGO_PLATFORM_ACCESS_TOKEN,
    /** specs/0226 REQ-B1 — `true` só no local/homologação: o vínculo OAuth pede ao Mercado Pago um
     * token de SANDBOX (`test_token: true` em `POST /oauth/token`). Sem isso, a conta de teste
     * vinculada recebe um token "de produção" que o Mercado Pago recusa ao gerar Pix
     * (`user_allowed_only_in_test` / 422 — conferido no sandbox em 24/11/2026). Em produção fica
     * desligado (ausente). */
    testToken: process.env.MERCADOPAGO_TEST_TOKEN === 'true',
  },
  /** Pedido explícito do usuário (follow-up) — automação de postagens no Instagram, mesmo
   * modelo OAuth do Mercado Pago (`mercadoPago` acima): cada restaurante autoriza ESTA
   * aplicação (Facebook Login for Business) e a gente recebe um token de acesso de longa
   * duração da Página/conta Instagram Business dele, salvo em
   * `Restaurant.instagramAccessToken`. `appId`/`appSecret` são da aplicação registrada no
   * Meta for Developers (developers.facebook.com/apps) — precisa ter os produtos "Facebook
   * Login" e "Instagram Graph API" configurados, e passar pela revisão de permissões do Meta
   * (`instagram_basic`, `instagram_content_publish`, `pages_show_list`,
   * `pages_read_engagement`) antes de publicar de verdade em produção (mesmo tipo de
   * dependência operacional já documentada em `specs/0174` pra submissão na Chrome Web
   * Store — aprovação não é instantânea). `redirectUri` é a URL de callback da retaguarda que
   * recebe o `code` do OAuth e repassa pro BFF. */
  facebook: {
    appId: process.env.FACEBOOK_APP_ID,
    appSecret: process.env.FACEBOOK_APP_SECRET,
    redirectUri: process.env.FACEBOOK_REDIRECT_URI,
    graphBaseUrl: process.env.FACEBOOK_GRAPH_BASE_URL || 'https://graph.facebook.com/v21.0',
  },
  /** specs/0175-cobranca-assinatura-asaas — cobrança da ASSINATURA da plataforma (lojista paga
   * a plataforma), nunca confundir com `asaas` acima (pedidos dos restaurantes). Reusa a MESMA
   * credencial `ASAAS_API_KEY`/`ASAAS_BASE_URL` (conta mãe — já é uma conta Asaas comum, capaz
   * de ter clientes/cobranças próprias, não só criar subcontas) — as 4 variáveis abaixo são as
   * únicas genuinamente novas desta spec. `webhookToken` nunca é o mesmo token por-restaurante
   * de `asaas`/`mercadoPago` (webhook/endpoint próprios, `PlatformBillingWebhookController`). */
  platformBilling: {
    pixKeyType: process.env.BILLING_PIX_KEY_TYPE,
    pixKey: process.env.BILLING_PIX_KEY,
    beneficiaryName: process.env.BILLING_PIX_BENEFICIARY_NAME,
    webhookToken: process.env.ASAAS_BILLING_WEBHOOK_TOKEN,
  },
  /** specs/0236 — app centralizado da BsDelivery no iFood: um único `clientId`/`clientSecret` para
   * todas as lojas (cada restaurante informa só o Merchant ID). Credenciais próprias gravadas no
   * restaurante (legado/teste, `Restaurant.ifoodClientId`) têm precedência — ver
   * `resolveIFoodCredentials`. */
  ifood: {
    baseUrl: process.env.IFOOD_BASE_URL || 'https://merchant-api.ifood.com.br',
    clientId: process.env.IFOOD_CLIENT_ID,
    clientSecret: process.env.IFOOD_CLIENT_SECRET,
  },
  /** specs/0121-integracao-uber-entregas — diferente do iFood acima: a Uber Direct usa o MESMO
   * host (api.uber.com) pra sandbox e produção (a distinção é só qual customer_id/credencial é
   * usado), então não dá pra alternar por `baseUrl`. `testMode` ativa o Robo Courier (entregador
   * simulado da Uber) nas chamadas de `UberDirectClient.createDelivery` — default `false`
   * (seguro pra produção); só ligar via `UBER_DIRECT_TEST_MODE=true` em ambiente de
   * desenvolvimento/teste, nunca em produção. */
  uberDirect: {
    testMode: process.env.UBER_DIRECT_TEST_MODE === 'true',
  },
  /** specs/0307-integracao-lalamove REQ-14 — credenciais são do restaurante (tela Integrações >
   * Lalamove); aqui só a trava de ambiente: com `LALAMOVE_ALLOW_PRODUCTION=false` (hml), a tela
   * recusa chave `pk_prod`, para teste de QA nunca gastar saldo real da carteira. */
  lalamove: {
    allowProduction: process.env.LALAMOVE_ALLOW_PRODUCTION !== 'false',
  },
  /** specs/0122-integracao-99food — diferente do iFood acima: `appId`/`appSecret` SÃO
   * credenciais de nível de app (plataforma mobbs, cadastradas uma única vez no portal de
   * parceiro 99Food), nunca por restaurante — o que é por restaurante é só `auth_token`
   * (`Restaurant.ninetyNineFoodAuthToken`, obtido depois da autorização self-service). Ver
   * `docs/99FOOD.md`. */
  ninetyNineFood: {
    baseUrl: process.env.NINETY_NINE_FOOD_BASE_URL || 'https://openapi.99food.com',
    appId: process.env.NINETY_NINE_FOOD_APP_ID,
    appSecret: process.env.NINETY_NINE_FOOD_APP_SECRET,
  },
  /** specs/0212-integracao-keeta — mesmo raciocínio do 99Food acima: `appId`/`appSecret` SÃO
   * credenciais de nível de app (plataforma mobbs, cadastradas no processo de desenvolvedor da
   * Keeta — `developers.mykeeta.com/#/signup`, NDA/SIT/UAT), nunca por restaurante — o que é por
   * restaurante é o par `accessToken`/`refreshToken` OAuth2 (`Restaurant.keetaAccessToken`/
   * `keetaRefreshToken`, obtidos depois da autorização self-service). `redirectUri` precisa ser
   * registrado junto à Keeta durante o SIT. Ver `docs/KEETA.md`. */
  keeta: {
    baseUrl: process.env.KEETA_BASE_URL || 'https://open.mykeeta.com',
    merchantAuthorizeUrl: process.env.KEETA_MERCHANT_AUTHORIZE_URL || 'https://merchant.mykeeta.com/m/web/openapi/authorize',
    appId: process.env.KEETA_APP_ID,
    appSecret: process.env.KEETA_APP_SECRET,
    redirectUri: process.env.KEETA_REDIRECT_URI,
  },
  /** specs/0308-integracao-rappi REQ-1 — credencial ÚNICA de integradora da plataforma (a Rappi
   * usa um par para todas as lojas); o restaurante só informa o Store ID. Em hml, apontar as bases
   * para os domínios DEV (`https://microservices.dev.rappi.com` / `https://api.dev.rappi.com`).
   * Intervalo do polling de contingência com piso de 45 s (padrão de performance da Rappi). */
  rappi: {
    legacyBaseUrl: process.env.RAPPI_LEGACY_BASE_URL || 'https://services.rappi.com.br',
    apiBaseUrl: process.env.RAPPI_API_BASE_URL || 'https://api.rappi.com.br',
    clientId: process.env.RAPPI_CLIENT_ID,
    clientSecret: process.env.RAPPI_CLIENT_SECRET,
    webhookSecret: process.env.RAPPI_WEBHOOK_SECRET,
    pollingIntervalMs: Math.max(45_000, Number(process.env.RAPPI_POLLING_INTERVAL_MS || 60_000) || 60_000),
  },
};
