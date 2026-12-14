/**
 * specs/0209-desacoplar-integracoes-cnpj-plataforma (substitui specs/0201 ADR-2) — liga/desliga
 * um dos switches globais (platform-wide, não por restaurante) no documento singleton
 * `platformConfig`. A escrita é sempre um script pontual rodado pelo usuário, nunca um endpoint
 * de API (ADR-2) — leitura é pública via `GET /platform/config`.
 *
 * Switches disponíveis (todos nascem `false` — fail-safe, ADR-4):
 *   asaasIntegrationEnabled            Asaas (subconta)
 *   mercadoPagoIntegrationEnabled      Mercado Pago (OAuth) — junto, os dois acima liberam
 *                                      "Cartão de Crédito Online" (REQ-2 de specs/0209: qualquer
 *                                      um dos dois já é suficiente, não precisa dos dois)
 *   ifoodIntegrationEnabled            menu iFood na retaguarda (visual só, sem enforcement no BFF)
 *   ninetyNineFoodIntegrationEnabled   menu 99Food na retaguarda (visual só, sem enforcement no BFF)
 *   keetaIntegrationEnabled            menu Keeta na retaguarda (visual só, sem enforcement no BFF)
 *   lalamoveIntegrationEnabled         menu Lalamove + botões no card; o BFF recusa config/cotação/
 *                                      despacho/cancelamento desligado (specs/0307 REQ-12)
 *   rappiIntegrationEnabled            menu Rappi; o BFF também não vincula loja nem processa pedidos
 *                                      desligado (specs/0308 REQ-13/ADR-3)
 *   kdsAppEnabled                      menu KDS na retaguarda (o app instalado não é bloqueado)
 *   comandaAppEnabled                  menu Comanda na retaguarda (o app instalado não é bloqueado)
 *   totemAppEnabled                    menu Autoatendimento na retaguarda (o totem instalado não é
 *                                      bloqueado, desde 02/12/2026) —
 *                                      platform-wide, não confundir com `restaurant.totemEnabled`
 *                                      (por restaurante)
 *   instagramAutomationEnabled        item "Automação Instagram" no menu da retaguarda
 *
 * Uso:
 *   npm run set:platform-config -- --key=asaasIntegrationEnabled --value=true
 *   npm run set:platform-config -- --key=kdsAppEnabled --value=false
 *
 * Atalhos de ativação (equivalentes, um por switch — ver package.json):
 *   npm run activate:asaas-integration
 *   npm run activate:mercadopago-integration
 *   npm run activate:ifood-integration
 *   npm run activate:99food-integration
 *   npm run activate:keeta-integration
 *   npm run activate:lalamove-integration
 *   npm run activate:rappi-integration
 *   npm run activate:kds-app
 *   npm run activate:comanda-app
 *   npm run activate:totem-app
 *   npm run activate:instagram-automation
 *
 * Ativar (--value=true) também carimba `<key>At` com a data/hora atual — usado só pra calcular a
 * tag "Novo" no menu (30 dias desde a ativação — era 10, ajuste 13/11/2026 — `isNew` em
 * `platform-config.controller.ts`). Reativar um switch já ligado antes (desligar e ligar de novo)
 * regrava o carimbo com a data atual, reiniciando a contagem — pedido explícito do usuário
 * (11/11/2026).
 *
 * Exceção: `mercadoPagoIntegrationEnabled` não carimba data — o Mercado Pago faz parte do
 * lançamento e nunca mostra "Novo" (specs/0226 REQ-A13).
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { PLATFORM_CONFIG_SINGLETON_ID, PlatformConfigModel } from '../src/modules/platform-config/infra/platform-config.mongoose.model';

const VALID_KEYS = [
  'asaasIntegrationEnabled',
  'mercadoPagoIntegrationEnabled',
  'ifoodIntegrationEnabled',
  'ninetyNineFoodIntegrationEnabled',
  'keetaIntegrationEnabled',
  'lalamoveIntegrationEnabled',
  'rappiIntegrationEnabled',
  'kdsAppEnabled',
  'comandaAppEnabled',
  'totemAppEnabled',
  'instagramAutomationEnabled',
] as const;
type ConfigKey = (typeof VALID_KEYS)[number];

// specs/0226 REQ-A13 — switches sem tag "Novo", portanto sem carimbo de ativação.
const KEYS_WITHOUT_NEW_TAG: readonly ConfigKey[] = ['mercadoPagoIntegrationEnabled'];

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (const arg of argv) {
    const match = /^--([a-zA-Z]+)=(.+)$/.exec(arg);
    if (match) args[match[1]] = match[2];
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const { key, value } = args;

  if (!key || !VALID_KEYS.includes(key as ConfigKey)) {
    console.error(`Uso: --key=<${VALID_KEYS.join('|')}> --value=true|false`);
    process.exit(1);
  }
  if (value !== 'true' && value !== 'false') {
    console.error('--value precisa ser "true" ou "false".');
    process.exit(1);
  }

  const dbUrl = process.env.DB_URL ?? 'mongodb://localhost:27017/mobbs-delivery';
  await mongoose.connect(dbUrl);
  try {
    const nextValue = value === 'true';
    const update: Record<string, unknown> = { [key]: nextValue };
    // Carimba a data só ao ATIVAR (nunca ao desligar) — reativar depois regrava com a data atual,
    // reiniciando os 10 dias da tag "Novo" (pedido explícito do usuário).
    if (nextValue && !KEYS_WITHOUT_NEW_TAG.includes(key as ConfigKey)) update[`${key}At`] = new Date();
    await PlatformConfigModel.updateOne(
      { _id: PLATFORM_CONFIG_SINGLETON_ID },
      { $set: update },
      { upsert: true, setDefaultsOnInsert: true },
    );

    const doc = await PlatformConfigModel.findById(PLATFORM_CONFIG_SINGLETON_ID).lean();
    console.log(`"${key}" agora é ${nextValue}.`);
    console.log('Estado atual de platformConfig:');
    console.log({
      asaasIntegrationEnabled: doc?.asaasIntegrationEnabled ?? false,
      mercadoPagoIntegrationEnabled: doc?.mercadoPagoIntegrationEnabled ?? false,
      ifoodIntegrationEnabled: doc?.ifoodIntegrationEnabled ?? false,
      ninetyNineFoodIntegrationEnabled: doc?.ninetyNineFoodIntegrationEnabled ?? false,
      keetaIntegrationEnabled: doc?.keetaIntegrationEnabled ?? false,
      lalamoveIntegrationEnabled: doc?.lalamoveIntegrationEnabled ?? false,
      rappiIntegrationEnabled: doc?.rappiIntegrationEnabled ?? false,
      kdsAppEnabled: doc?.kdsAppEnabled ?? false,
      comandaAppEnabled: doc?.comandaAppEnabled ?? false,
      totemAppEnabled: doc?.totemAppEnabled ?? false,
      instagramAutomationEnabled: doc?.instagramAutomationEnabled ?? false,
    });
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
