import type { Request, Response, Server } from 'restify';
import { ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { normalizePhoneNumber } from '../../../shared/utils/normalize-phone-number';
import { IOperatorDraft } from '../../operator-drafts/domain/entities/operator-draft.entity';
import { IOperatorDraftRepository } from '../../operator-drafts/domain/repositories/operator-draft.repository.interface';
import { IEncomenda } from '../domain/entities/encomenda.entity';
import { IEncomendaRepository } from '../domain/repositories/encomenda.repository.interface';
import { listEncomendasQuerySchema, saveEncomendaSchema } from './encomendas.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

const SLOTS = [1, 2] as const;

export const NO_FREE_PDV_SLOT_MESSAGE =
  'Os dois espaços do PDV estão em uso. Finalize ou cancele um deles antes de converter a encomenda.';

/** Espaço do PDV sem nada montado (nem item, nem cliente) — pode receber a encomenda. */
function isEmptyDraft(draft: IOperatorDraft): boolean {
  return draft.status === 'draft' && draft.items.length === 0 && !draft.customerName && !draft.customerPhone;
}

/** Observação do pedido: identifica a encomenda na comanda impressa e no PDV. */
function orderNotes(encomenda: IEncomenda): string {
  return encomenda.notes ? `Encomenda nº ${encomenda.number} — ${encomenda.notes}` : `Encomenda nº ${encomenda.number}`;
}

/**
 * specs/0250-encomendas — encomendas do restaurante do operador logado (mesmo isolamento
 * `restaurants/me/*` de `suppliers`/`coupons`), restritas a Dono/Gerente/Caixa (REQ-1). A
 * conversão (REQ-7) não cria pedido aqui: leva a encomenda para um espaço do PDV do operador como
 * balcão, e a finalização de sempre (`OperatorDraftsController`) cria o pedido e marca a encomenda.
 */
export class EncomendasController extends BaseRouter {
  constructor(
    private readonly encomendaRepository: IEncomendaRepository,
    private readonly operatorDraftRepository: IOperatorDraftRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];

    // REQ-4 — ordenada pela retirada; sem `status`, todas.
    application.get('/restaurants/me/encomendas', ...authenticated, async (req: Request, res: Response) => {
      const { status } = parseBody(listEncomendasQuerySchema, req.query ?? {});
      res.json(200, await this.encomendaRepository.listByRestaurant(req.restaurantId!, status));
    });

    // REQ-2/REQ-11
    application.post('/restaurants/me/encomendas', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(saveEncomendaSchema, req.body);
      const encomenda = await this.encomendaRepository.create(
        req.restaurantId!,
        { ...payload, customerPhone: normalizePhoneNumber(payload.customerPhone) },
        req.operatorId,
      );
      res.json(201, encomenda);
    });

    // REQ-6 — só pendente.
    application.put('/restaurants/me/encomendas/:id', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(saveEncomendaSchema, req.body);
      await this.findOwned(req.params.id, req.restaurantId!);
      const updated = await this.encomendaRepository.updatePending(req.params.id, {
        ...payload,
        customerPhone: normalizePhoneNumber(payload.customerPhone),
      });
      if (!updated) throw new ConflictError('Só encomenda pendente pode ser alterada');
      res.json(200, updated);
    });

    // REQ-6 — só pendente.
    application.post('/restaurants/me/encomendas/:id/cancel', ...authenticated, async (req: Request, res: Response) => {
      await this.findOwned(req.params.id, req.restaurantId!);
      const cancelled = await this.encomendaRepository.cancelPending(req.params.id);
      if (!cancelled) throw new ConflictError('Só encomenda pendente pode ser cancelada');
      res.json(200, cancelled);
    });

    // REQ-7/REQ-9 — leva a encomenda para um espaço do PDV do operador e devolve qual.
    application.post('/restaurants/me/encomendas/:id/convert', ...authenticated, async (req: Request, res: Response) => {
      const encomenda = await this.findOwned(req.params.id, req.restaurantId!);
      if (encomenda.status !== 'pendente') throw new ConflictError('Só encomenda pendente pode ser convertida em pedido');
      res.json(200, { slot: await this.loadIntoPdv(encomenda, req.restaurantId!, req.operatorId!) });
    });
  }

  private async loadIntoPdv(encomenda: IEncomenda, restaurantId: string, operatorId: string): Promise<1 | 2> {
    const drafts = await Promise.all(SLOTS.map((slot) => this.operatorDraftRepository.findOrCreate(restaurantId, operatorId, slot)));

    // REQ-9 — já está num espaço deste operador: reabre o mesmo, nunca duplica.
    const existing = drafts.find((draft) => draft.encomendaId === encomenda.id);
    if (existing) return existing.slot;

    for (const draft of drafts.filter(isEmptyDraft)) {
      const result = await this.operatorDraftRepository.save(restaurantId, operatorId, draft.slot, draft.revision, {
        modality: 'counter',
        items: encomenda.items,
        customerId: encomenda.customerId,
        customerName: encomenda.customerName,
        customerPhone: encomenda.customerPhone,
        notes: orderNotes(encomenda),
        encomendaId: encomenda.id,
        lastEditedFrom: 'web',
      });
      // Conflito: o espaço mudou entre a leitura e a escrita (extensão/outra aba) — tenta o próximo.
      if (result.ok) return draft.slot;
    }
    throw new ConflictError(NO_FREE_PDV_SLOT_MESSAGE);
  }

  private async findOwned(id: string, restaurantId: string): Promise<IEncomenda> {
    const encomenda = await this.encomendaRepository.findById(id);
    if (!encomenda || encomenda.restaurantId !== restaurantId) throw new NotFoundError('Encomenda não encontrada');
    return encomenda;
  }
}
