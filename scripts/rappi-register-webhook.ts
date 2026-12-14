/**
 * specs/0308-integracao-rappi REQ-4 — cadastra na Rappi os webhooks da integração (uma vez por
 * ambiente), apontando para `${BFF_PUBLIC_BASE_URL}/webhooks/rappi?event=<EVENTO>`:
 * NEW_ORDER, ORDER_EVENT_CANCEL, ORDER_OTHER_EVENT e PING. Cadastra já com as lojas vinculadas
 * (`rappiStoreId`) — as próximas entram sozinhas ao vincular na tela.
 *
 * Uso: `npm run rappi:register-webhook` (lê `.env`: RAPPI_CLIENT_ID, RAPPI_CLIENT_SECRET, bases e
 * DB_URL). Imprime o `secret` devolvido pela Rappi para gravar em `RAPPI_WEBHOOK_SECRET` no
 * `.env` do servidor. Se cada evento devolver um secret diferente (Q-10), o script avisa.
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { environment } from '../src/shared/config/environment';
import { RestaurantModel } from '../src/modules/restaurants/infra/models/restaurant.mongoose.model';
import { RappiAuthService } from '../src/modules/rappi-integration/infra/rappi-auth.service';
import { RAPPI_WEBHOOK_EVENTS, RappiClient } from '../src/modules/rappi-integration/infra/rappi-client';
import { RAPPI_WEBHOOK_PATH } from '../src/modules/rappi-integration/presentation/rappi-webhook.controller';

async function main(): Promise<void> {
  const client = new RappiClient(environment.rappi.legacyBaseUrl, environment.rappi.apiBaseUrl);
  const auth = new RappiAuthService(client, environment.rappi.clientId, environment.rappi.clientSecret);
  if (!auth.isConfigured()) throw new Error('Defina RAPPI_CLIENT_ID e RAPPI_CLIENT_SECRET no .env.');

  await mongoose.connect(environment.db.url);
  const restaurants = await RestaurantModel.find({ rappiStoreId: { $exists: true, $ne: null } }, { rappiStoreId: 1 }).lean();
  const storeIds = restaurants.map((restaurant) => String(restaurant.rappiStoreId));
  await mongoose.disconnect();

  const secrets = new Set<string>();
  for (const event of RAPPI_WEBHOOK_EVENTS) {
    const url = `${environment.server.publicBaseUrl}${RAPPI_WEBHOOK_PATH}?event=${event}`;
    const { secret } = await auth.withToken((token) => client.createWebhook(token, event, url, storeIds));
    console.log(`${event}: cadastrado (${storeIds.length} loja(s)) -> ${url}`);
    if (secret) secrets.add(secret);
  }

  if (secrets.size === 0) console.log('A Rappi não devolveu secret; confira no Integrations Manager.');
  else if (secrets.size === 1) console.log(`\nGrave no .env do servidor: RAPPI_WEBHOOK_SECRET=${[...secrets][0]}`);
  else console.log(`\nATENÇÃO: a Rappi devolveu ${secrets.size} secrets diferentes (um por evento, Q-10). O BFF hoje aceita um só — ajuste antes de usar.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
