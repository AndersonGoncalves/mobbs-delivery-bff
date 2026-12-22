import type { Request, Response, Server } from 'restify';
import { ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IReferral, REFERRAL_STATUSES } from '../domain/entities/referral.entity';
import {
  daysSince,
  findReferrerCoincidences,
  IReferredRestaurantActivitySource,
  REFERRAL_MIN_DAYS,
  REFERRAL_MIN_DELIVERED_ORDERS,
} from '../domain/services/referral-qualification.service';
import { IReferralRepository } from '../domain/repositories/referral.repository.interface';
import { ICustomerPixKeyRepository } from '../domain/repositories/customer-pix-key.repository.interface';
import { decryptField } from '../../../shared/crypto/field-encryption';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0110 REQ-7/REQ-8 — painel da plataforma: lista as indicações de clientes com o contato de
 * quem indicou, e marca cada recompensa como paga. Protegido pelo mesmo middleware de admin do
 * `specs/0106` (`PLATFORM_ADMIN_EMAILS`).
 */
export class PlatformReferralsController extends BaseRouter {
  constructor(
    private readonly referralRepository: IReferralRepository,
    private readonly customerRepository: ICustomerRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly pixKeyRepository: ICustomerPixKeyRepository,
    private readonly platformAdminMiddleware: AsyncHandler,
    // specs/0361 REQ-17 — situação da loja indicada e alerta de coincidência. Opcional só para os testes antigos.
    private readonly activitySource?: IReferredRestaurantActivitySource,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const adminAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.platformAdminMiddleware];

    application.get('/platform/referrals', ...adminAuthenticated, async (req: Request, res: Response) => {
      const rawStatus = typeof req.query?.status === 'string' ? req.query.status : undefined;
      const status = REFERRAL_STATUSES.find((value) => value === rawStatus);
      const referrals = await this.referralRepository.listAll({ status });

      const rows = await Promise.all(referrals.map((referral) => this.buildRow(referral)));
      res.json(200, rows);
    });

    application.patch('/platform/referrals/:id/paid', ...adminAuthenticated, async (req: Request, res: Response) => {
      const referral = await this.referralRepository.findById(req.params.id);
      if (!referral) throw new NotFoundError('Indicação não encontrada');
      // specs/0361 REQ-17 — a loja indicada ainda não cumpriu a regra: não pode ser paga.
      if (referral.status === 'aguardando') {
        throw new ConflictError('Indicação aguardando: a loja indicada ainda não pagou a 1ª mensalidade nem completou 30 dias com 10 pedidos entregues');
      }

      // Já paga: devolve como está, sem trocar a data do pagamento original (REQ-7).
      const updated = await this.referralRepository.markPaid(referral.id, new Date());
      res.json(200, await this.buildRow(updated ?? referral));
    });
  }

  private async buildRow(referral: IReferral) {
    const [customer, restaurant, pixRecord, activity] = await Promise.all([
      this.customerRepository.findById(referral.referrerCustomerId),
      this.restaurantRepository.findById(referral.referredRestaurantId),
      this.pixKeyRepository.findByCustomerId(referral.referrerCustomerId),
      this.activitySource ? this.activitySource.get(referral.referredRestaurantId, referral.referrerCustomerId) : Promise.resolve(null),
    ]);
    return {
      id: referral.id,
      status: referral.status,
      rewardCents: referral.rewardCents,
      createdAt: referral.createdAt,
      paidAt: referral.paidAt ?? null,
      // Sem cadastro de cliente (nunca fez o primeiro PUT), o painel mostra só o id.
      referrer: {
        id: referral.referrerCustomerId,
        name: customer?.name ?? null,
        email: customer?.email ?? null,
        phone: customer?.phone ?? null,
        // specs/0112 REQ-5/REQ-6 — chave completa para o dono pagar; null = "sem chave Pix".
        pixKey: pixRecord ? { type: pixRecord.type, key: decryptField(pixRecord.encryptedValue) } : null,
      },
      referredRestaurant: { id: referral.referredRestaurantId, name: restaurant?.name ?? null },
      // specs/0361 REQ-17 — situação da loja indicada frente à regra (dias, pedidos entregues, mensalidade).
      qualification: {
        daysSinceSignup: daysSince(referral.createdAt, new Date()),
        minDays: REFERRAL_MIN_DAYS,
        deliveredOrders: activity?.deliveredOrders ?? null,
        distinctCustomers: activity?.distinctCustomers ?? null,
        minDeliveredOrders: REFERRAL_MIN_DELIVERED_ORDERS,
        monthlyFeePaidAt: activity?.firstPaidFeeAt ?? null,
        restaurantActive: activity ? activity.exists && activity.active : null,
        qualifiedAt: referral.qualifiedAt ?? null,
        qualificationReason: referral.qualificationReason ?? null,
      },
      // specs/0361 REQ-17 — WhatsApp/e-mail da loja iguais aos de quem indicou (provável autoindicação).
      coincidences: activity ? findReferrerCoincidences({ phone: customer?.phone, email: customer?.email }, activity.contact) : [],
    };
  }
}
