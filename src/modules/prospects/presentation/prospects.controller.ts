import type { Request, Response, Server } from 'restify';
import { ConflictError, InternalServerError, TooManyRequestsError } from 'restify-errors';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { environment } from '../../../shared/config/environment';
import { s3Client } from '../../../shared/storage/s3-client';
import { buildPlatformUploadKey } from '../domain/build-platform-upload-key';
import { PlacesGoogleQuotaError, PlacesLimitReachedError } from '../domain/places-search-limits';
import { findProspectCategory } from '../domain/prospect-categories';
import { IProspectRepository } from '../domain/repositories/prospect.repository.interface';
import { IProspectOutreachService, ProspectBatchRefusedError } from '../domain/services/i-prospect-outreach.service';
import { ProspectSearchService } from '../domain/services/prospect-search.service';
import {
  contactAdHocSchema,
  contactProspectsSchema,
  listProspectsQuerySchema,
  presignPlatformUploadSchema,
  saveProspectsSchema,
  searchProspectsQuerySchema,
} from './prospects.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0123-prospeccao-restaurantes-google-maps / specs/0124-campanha-whatsapp-prospects —
 * painel da plataforma, protegido por `platformAdminMiddleware` (REQ-1, mesmo padrão de
 * `PlatformController`). Rotas sob `/platform/prospects*`, nunca `/restaurants/me/*` — não é um
 * recurso de restaurante cliente.
 */
export class ProspectsController extends BaseRouter {
  constructor(
    private readonly prospectSearchService: Pick<ProspectSearchService, 'search' | 'getUsage'>,
    private readonly prospectRepository: IProspectRepository,
    private readonly platformAdminMiddleware: AsyncHandler,
    private readonly prospectOutreachService: IProspectOutreachService,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const adminAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.platformAdminMiddleware];

    // REQ-5 — busca na Google Places API; não salva nada ainda (salvar é REQ-6, rota própria).
    // specs/0395 — resultado guardado (REQ-1, `refresh=true` força a Google), quadrantes só com
    // `expand=true` (REQ-2), limite próprio do dia/mês (REQ-3) e o saldo na resposta (REQ-4).
    application.get('/platform/prospects/search', ...adminAuthenticated, async (req: Request, res: Response) => {
      const query = parseBody(searchProspectsQuerySchema, req.query);
      const category = findProspectCategory(query.category)!; // já validado pelo enum do schema
      try {
        const result = await this.prospectSearchService.search(
          {
            category: category.value,
            latitude: query.latitude,
            longitude: query.longitude,
            radiusMeters: query.radiusMeters,
            query: category.label,
            placesType: category.placesType,
          },
          { refresh: query.refresh, expand: query.expand },
        );
        res.json(200, result);
      } catch (error) {
        // specs/0395 REQ-3/REQ-5 — limite próprio ou cota da Google: mensagem clara, 429.
        if (error instanceof PlacesLimitReachedError || error instanceof PlacesGoogleQuotaError) {
          throw new TooManyRequestsError(error.message);
        }
        // REQ-8 — chave ausente ou falha da API da Google: aviso claro, nunca derruba o painel.
        throw new InternalServerError(error instanceof Error ? error.message : 'Falha ao buscar na Google Places API');
      }
    });

    // specs/0395 REQ-4 — saldo do dia e do mês, para a tela mostrar ao abrir.
    application.get('/platform/prospects/search/usage', ...adminAuthenticated, async (_req: Request, res: Response) => {
      res.json(200, await this.prospectSearchService.getUsage());
    });

    // REQ-6/REQ-9 — salva os selecionados; ignora (não duplica) quem já existe por placeId.
    application.post('/platform/prospects', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { items } = parseBody(saveProspectsSchema, req.body);
      const saved = [];
      for (const item of items) {
        const existing = await this.prospectRepository.findByPlaceId(item.placeId);
        saved.push(existing ?? (await this.prospectRepository.create(item)));
      }
      res.json(201, saved);
    });

    // REQ-7 — lista os já salvos, opcionalmente filtrados por ramo.
    application.get('/platform/prospects', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { category } = parseBody(listProspectsQuerySchema, req.query);
      const prospects = await this.prospectRepository.listAll(category);
      res.json(200, prospects);
    });

    // specs/0247 REQ-4/REQ-5 — começa o lote em segundo plano e responde na hora (um lote de 30
    // leva minutos; esperar aqui estourava o limite de 60 s do nginx).
    application.post('/platform/prospects/contact', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { prospectIds, message, imageUrl } = parseBody(contactProspectsSchema, req.body);
      try {
        const batch = await this.prospectOutreachService.startBatch(prospectIds, message, imageUrl);
        res.json(202, { batch });
      } catch (error) {
        if (error instanceof ProspectBatchRefusedError) throw new ConflictError(error.message);
        throw error;
      }
    });

    // specs/0247 REQ-4/REQ-9 — progresso do lote atual (ou resultado do último).
    application.get('/platform/prospects/contact/status', ...adminAuthenticated, async (_req: Request, res: Response) => {
      res.json(200, { batch: this.prospectOutreachService.getBatch() });
    });

    // specs/0247 REQ-8
    application.post('/platform/prospects/contact/stop', ...adminAuthenticated, async (_req: Request, res: Response) => {
      res.json(200, { batch: this.prospectOutreachService.stopBatch() });
    });

    // specs/0124 REQ-11/REQ-11.1 — número avulso, fora da lista de prospects; nunca cria/atualiza
    // nenhum registro.
    application.post('/platform/prospects/contact-adhoc', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { phone, message, imageUrl } = parseBody(contactAdHocSchema, req.body);
      try {
        await this.prospectOutreachService.contactAdHoc(phone, message, imageUrl);
        res.json(200, { success: true });
      } catch (error) {
        throw new InternalServerError(error instanceof Error ? error.message : 'Falha ao enviar mensagem');
      }
    });

    // specs/0124 REQ-3 — mesmo padrão de presign de `UploadsController`, mas sem `restaurantId`
    // (imagem da mensagem de abordagem não pertence a nenhum restaurante).
    application.post('/platform/prospects/uploads/presign', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { filename } = parseBody(presignPlatformUploadSchema, req.body);
      const key = buildPlatformUploadKey(filename);

      const uploadUrl = await getSignedUrl(
        s3Client,
        new PutObjectCommand({ Bucket: environment.s3.bucket, Key: key }),
        { expiresIn: 300 },
      );
      const publicUrl = `https://${environment.s3.bucket}.s3.${environment.s3.region}.amazonaws.com/${key}`;

      res.json(200, { uploadUrl, publicUrl });
    });
  }
}
