import type { Request, Response, Server } from 'restify';
import { z } from 'zod';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { parseBody } from '../../../shared/http/validate';
import type { ISupportSettingsRepository } from '../domain/support-settings';
import type { IRestaurantSupportProviderResolver } from '../domain/restaurant-support-provider';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
// Pedido explícito do usuário (18/11/2026) — sem DDI (é sempre Brasil, "55" completado só na
// hora de montar o link `wa.me` no web); aqui só DDD + número (10 ou 11 dígitos).
const whatsappSchema = z.string().trim().regex(/^[1-9]\d{9,10}$/, 'Informe WhatsApp com DDD, somente números');
const centsSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const supportSettingsSchema = z.object({
  whatsapp: whatsappSchema,
  commercialWhatsapp: whatsappSchema,
  financialWhatsapp: whatsappSchema,
  email: z.string().trim().max(254).email(),
  commercialEmail: z.string().trim().max(254).email(),
  financialEmail: z.string().trim().max(254).email(),
  businessHours: z.string().trim().min(1).max(500),
  trainingPriceCents: centsSchema,
  trainingUnlimitedItems: z.boolean(),
  trainingIncludedItems: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  trainingExtraItemPriceCents: centsSchema,
}).strict();

export class SupportController extends BaseRouter {
  constructor(
    private readonly settingsRepository: ISupportSettingsRepository,
    private readonly platformAdminMiddleware: AsyncHandler,
    // specs/0309 REQ-18 — opcionais: sem eles, `/support/mine` não é registrada.
    private readonly supportProviderResolver?: IRestaurantSupportProviderResolver,
    private readonly restaurantOperatorMiddleware?: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.get('/support/public', async (_req: Request, res: Response) => {
      res.json(200, await this.settingsRepository.get());
    });
    // specs/0309 REQ-18/REQ-19/REQ-20 — quem faz o suporte DESTE restaurante (revendedor ou plataforma). Sem a guarda
    // de cobrança: restaurante bloqueado também precisa achar o suporte.
    if (this.supportProviderResolver && this.restaurantOperatorMiddleware) {
      const resolver = this.supportProviderResolver;
      application.get('/support/mine', firebaseAuthMiddleware, this.restaurantOperatorMiddleware, async (req: Request, res: Response) => {
        res.json(200, await resolver.resolve(req.restaurantId!));
      });
    }
    const adminAuthenticated = [firebaseAuthMiddleware, this.platformAdminMiddleware];
    application.get('/platform/support-settings', ...adminAuthenticated, async (_req: Request, res: Response) => {
      res.json(200, await this.settingsRepository.get());
    });
    application.put('/platform/support-settings', ...adminAuthenticated, async (req: Request, res: Response) => {
      const settings = parseBody(supportSettingsSchema, req.body);
      res.json(200, await this.settingsRepository.update(settings));
    });
  }
}
