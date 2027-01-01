import type { Request, Response, Server } from 'restify';
import { ConflictError, ForbiddenError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { IRestaurantRepository } from '../domain/repositories/restaurant.repository.interface';
import { IRestaurantOperatorRepository } from '../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IAdditionalGroupTemplateRepository } from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { generateUniqueSlug } from '../domain/generate-unique-slug';
import { seedDefaultCatalog } from '../domain/seed-default-catalog';
import { buildNewRestaurantInput } from '../domain/build-new-restaurant-input';
import { IReferralRepository } from '../../referrals/domain/repositories/referral.repository.interface';
import { IReferralCodeRepository } from '../../referrals/domain/repositories/referral-code.repository.interface';
import { REFERRAL_REWARD_CENTS } from '../../referrals/domain/entities/referral.entity';
import { signupSchema, signupWithAccountSchema } from './restaurants.schemas';
import { signupAccountRateLimitMiddleware } from '../../../shared/http/rate-limits';
import { type IFirebaseAccountService, withNewFirebaseAccount } from '../../../shared/auth/firebase-account.service';
import type { z } from 'zod';
import type { IReseller } from '../../resellers/domain/entities/reseller.entity';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { IResellerRepository } from '../../resellers/domain/repositories/reseller.repository.interface';
import { IResellerClientRepository } from '../../resellers/domain/repositories/reseller-client.repository.interface';
import { resellerApprovalStatus } from '../../resellers/domain/entities/reseller.entity';
import { ISignupWelcomeNotifier } from '../domain/services/i-signup-welcome-notifier';
import type { SignupAbuseGuard } from '../domain/services/signup-abuse-guard';
import { getClientIp } from '../../../shared/http/client-ip';
import { signupRejected } from '../../../shared/http/signup-rejected.error';
import { isDisposableEmail } from '../../../shared/utils/disposable-email';

type SignupInput = z.infer<typeof signupSchema>;
interface SignupContext {
  reseller: IReseller | null;
  viaApprovedReseller: boolean;
  signupIp: string | undefined;
  signupUserAgent: string | undefined;
}

/**
 * specs/0038-autocadastro-restaurante — cria o restaurante e o primeiro operador (papel `dono`)
 * automaticamente, sem passo manual. Só `firebaseAuthMiddleware` (sem
 * `restaurantOperatorMiddleware`, que exigiria um operador já existente — esta rota cria o
 * primeiro). Controller dedicado, não dentro de `RestaurantsController`, pra não precisar
 * injetar `IRestaurantOperatorRepository` em toda rota já existente de `/restaurants/...`.
 */
export class RestaurantSignupController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly restaurantOperatorRepository: IRestaurantOperatorRepository,
    private readonly menuCategoryRepository: IMenuCategoryRepository,
    private readonly productRepository: IProductRepository,
    private readonly additionalGroupTemplateRepository: IAdditionalGroupTemplateRepository,
    // specs/0110 REQ-4 — vínculo de indicação de cliente, só quando o `?ref=` é válido.
    private readonly referralRepository: IReferralRepository,
    private readonly referralCodeRepository: IReferralCodeRepository,
    // Matérias-primas padrão do autocadastro (`DEFAULT_RAW_MATERIALS`).
    private readonly rawMaterialRepository: IRawMaterialRepository,
    // specs/0189-painel-revenda REQ-10 — vínculo automático de cliente efetivado, só quando o
    // `?revenda=` é de um revendedor ativo.
    private readonly resellerRepository: IResellerRepository,
    private readonly resellerClientRepository: IResellerClientRepository,
    // specs/0312 REQ-5 — opcional: sem ele (testes antigos), o cadastro só não manda boas-vindas.
    private readonly signupWelcomeNotifier?: ISignupWelcomeNotifier,
    // specs/0361 REQ-6/REQ-7 — opcional: sem ele (testes antigos), o cadastro não confere limite por IP, WhatsApp
    // repetido nem se o número tem WhatsApp.
    private readonly signupAbuseGuard?: SignupAbuseGuard,
    // specs/0378 — opcional: sem ele (testes antigos), só a rota antiga (com login) funciona.
    private readonly firebaseAccounts?: IFirebaseAccountService,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.post('/restaurants/signup', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const input = parseBody(signupSchema, req.body);
      const email = req.user!.email;
      if (!email) {
        throw new ForbiddenError('Conta sem e-mail associado');
      }
      const context = await this.checkSignup(req, email, input.whatsapp);
      await this.register(req, res, input, email, req.user!.uid, context);
    });

    // specs/0378 REQ-1/REQ-3/REQ-4/REQ-9 — cadastro sem login: as travas rodam ANTES de existir conta; só com tudo
    // aprovado o BFF cria a conta no Firebase (Admin SDK) e a loja. Falha depois de criar a conta → conta apagada.
    application.post('/restaurants/signup/account', signupAccountRateLimitMiddleware, async (req: Request, res: Response) => {
      const { email, password, ...input } = parseBody(signupWithAccountSchema, req.body);
      if (!this.firebaseAccounts) throw new Error('Cadastro com criação de conta indisponível (serviço do Firebase não configurado).');
      const context = await this.checkSignup(req, email, input.whatsapp);
      await withNewFirebaseAccount(this.firebaseAccounts, email, password, (uid) => this.register(req, res, input, email, uid, context));
    });
  }

  /** specs/0361 + specs/0378 REQ-1 — tudo que pode recusar o cadastro, antes de criar qualquer coisa. */
  private async checkSignup(req: Request, email: string, whatsapp: string): Promise<SignupContext> {
    // specs/0361 REQ-8 — caixa de e-mail descartável não abre loja.
    if (isDisposableEmail(email)) {
      throw signupRejected('DISPOSABLE_EMAIL');
    }

    // REQ-4 (AC-4) — checa todo vínculo (ativo ou não), não só `findActiveOperatorByEmail`,
    // pra não permitir reabrir cadastro reativando um e-mail já usado num restaurante diferente.
    const existingOperator = await this.restaurantOperatorRepository.findByEmail(email);
    if (existingOperator) {
      throw new ConflictError('Este e-mail já está associado a um restaurante');
    }

    // specs/0189-painel-revenda REQ-10/REQ-11 — `?revenda=` opcional, código de um revendedor;
    // espaço de código SEPARADO do `?ref=` abaixo (plan.md/spec — evita colisão entre os dois
    // atores). Código inválido/inexistente/de revendedor inativo não bloqueia o cadastro, só
    // não cria vínculo nenhum (mesmo racional do `?ref=`).
    const revendaCode = typeof req.query?.revenda === 'string' ? req.query.revenda.trim().toUpperCase() : '';
    const reseller = revendaCode ? await this.resellerRepository.findByCode(revendaCode) : null;
    const viaApprovedReseller = !!reseller && reseller.isActive && resellerApprovalStatus(reseller) === 'aprovado';
    // specs/0361 REQ-7/REQ-9 — IP real (REQ-10) e navegador, gravados na loja.
    const signupIp = getClientIp(req);
    const userAgentHeader = req.headers?.['user-agent'];
    const signupUserAgent = (Array.isArray(userAgentHeader) ? userAgentHeader[0] : userAgentHeader)?.slice(0, 500) || undefined;
    // specs/0361 REQ-6/REQ-7 — limite por IP (fora o link do revendedor), WhatsApp de outra loja e "tem WhatsApp?".
    await this.signupAbuseGuard?.assertCanSignup({ ip: signupIp, phone: whatsapp, viaApprovedReseller });
    return { reseller, viaApprovedReseller, signupIp, signupUserAgent };
  }

  /** Cria a loja, o operador dono (`createdByUid` = `uid`), vínculos e catálogo inicial, e responde 201. */
  private async register(req: Request, res: Response, input: SignupInput, email: string, uid: string, context: SignupContext): Promise<void> {
    const { name, ownerName, whatsapp, businessType } = input;
    const { reseller, viaApprovedReseller, signupIp, signupUserAgent } = context;
    const slug = await generateUniqueSlug(name, this.restaurantRepository);
    // specs/0110 REQ-4/REQ-5 — `?ref=` opcional, código de um cliente do app. Código inválido ou
    // inexistente não bloqueia o cadastro: só não cria indicação nenhuma.
    const refCode = typeof req.query?.ref === 'string' ? req.query.ref.trim().toUpperCase() : '';
    const referrerCustomerId = refCode ? await this.referralCodeRepository.findCustomerIdByCode(refCode) : null;
    // Defaults de restaurante recém-criado — ver `buildNewRestaurantInput` (domain/).
    // specs/0249 S12 — a loja do autocadastro nasce FECHADA, com os passos "Confirmar endereço" e
    // "Confirmar horário" pendentes (a Home mostra o que falta; o servidor recusa abrir antes).
    // Fica aqui, não em `buildNewRestaurantInput`, pra valer só para o autocadastro.
    const restaurant = await this.restaurantRepository.create({
      ...buildNewRestaurantInput({ name, slug, phone: whatsapp, businessType }),
      isActive: false,
      openingConfirmation: { addressConfirmedAt: null, businessHoursConfirmedAt: null },
      signupIp,
      ...(signupUserAgent ? { signupUserAgent } : {}),
      ...(viaApprovedReseller ? { signupViaReseller: true } : {}),
    });
    // specs/0361 REQ-1 — `createdByUid`: esta conta criou a loja e entra nela mesmo antes de confirmar o e-mail.
    await this.restaurantOperatorRepository.create(restaurant.id, email, 'dono', ownerName, undefined, undefined, uid);
    // specs/0361 REQ-17 — a indicação nasce `aguardando` (o repositório grava assim); só vira "a pagar" com a 1ª
    // mensalidade paga ou 30 dias + 10 pedidos entregues (`ReferralQualificationService`).
    if (referrerCustomerId) {
      await this.referralRepository.create({
        referrerCustomerId,
        referredRestaurantId: restaurant.id,
        rewardCents: REFERRAL_REWARD_CENTS,
      });
    }
    // REQ-10 — restaurante recém-criado nunca tem vínculo prévio, então não há colisão possível
    // aqui (diferente da conversão manual, que checa explicitamente — plan.md decisão 3).
    // specs/0361 REQ-24 — continua automático (origem `link`), mas só para revendedor já aprovado (REQ-19).
    if (reseller && viaApprovedReseller) {
      await this.resellerClientRepository.create({ resellerId: reseller.id, restaurantId: restaurant.id, origin: 'link' });
    }
    // REQ-9 — catálogo inicial típico do tipo de negócio, sem imagem, pronto pro dono editar.
    await seedDefaultCatalog(restaurant.id, businessType, {
      menuCategoryRepository: this.menuCategoryRepository,
      productRepository: this.productRepository,
      additionalGroupTemplateRepository: this.additionalGroupTemplateRepository,
      rawMaterialRepository: this.rawMaterialRepository,
    });

    res.json(201, { restaurantId: restaurant.id, slug: restaurant.slug });
    // specs/0312 REQ-5 — boas-vindas no WhatsApp do dono DEPOIS da resposta: o cadastro nunca espera nem falha
    // por causa delas (o notificador não lança; o `.catch` é só a última garantia).
    if (whatsapp && this.signupWelcomeNotifier) {
      void this.signupWelcomeNotifier.notify({ phone: whatsapp, restaurantName: name, slug: restaurant.slug }).catch((error: unknown) => {
        console.error('[signup-welcome] erro inesperado:', error);
      });
    }
  }
}
