import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { getClientIp } from '../../../shared/http/client-ip';
import { buildSupportOperator, SUPPORT_OPERATOR_ID } from '../../../shared/http/support-access';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole, requireOwnerRole } from '../../../shared/http/require-operator-role.middleware';
import { diffFields, recordAudit } from '../../audit-log/domain/audit-recorder';
import { IEmailService } from '../../../shared/email/i-email-service';
import { IRestaurantOperatorRepository } from '../domain/repositories/restaurant-operator.repository.interface';
import { duplicateOperatorNameIds } from '../domain/operator-name';
import { assertOperatorNameAvailable } from './assert-operator-name';
import {
  addOperatorSchema,
  updateOperatorFullAccessSchema,
  updateOperatorLocationSchema,
  updateOperatorProfileSchema,
  updateOperatorRoleSchema,
} from '../../restaurants/presentation/restaurants.schemas';

/** specs/0241 — nomes dos papéis no registro de atividades. */
const ROLE_LABELS: Record<string, string> = {
  dono: 'Dono', gerente: 'Gerente', financeiro: 'Caixa', garcom: 'Garçom', motoboy: 'Motoboy', cozinha: 'Cozinha',
};

function operatorLabel(operator: { name?: string; email: string }): string {
  return operator.name ? `${operator.name} (${operator.email})` : operator.email;
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;


/**
 * specs/0010-configuracao-restaurante REQ-12/REQ-13 — gestão da allowlist de e-mails com acesso à
 * retaguarda do próprio restaurante (nunca de outro, `restaurantId` sempre do token via
 * `restaurantOperatorMiddleware`, nunca de parâmetro de rota).
 *
 * Dono e gerente podem administrar operadores, mas só o dono concede acesso total. A titularidade
 * não pode ser removida, e gerente não pode alterar o papel do dono ou promover outro operador.
 */
export class RestaurantOperatorsController extends BaseRouter {
  constructor(
    private readonly operatorRepository: IRestaurantOperatorRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    // Pedido explícito do usuário (follow-up) — e-mail de aviso de novo login.
    private readonly emailService: IEmailService,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const authenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware];
    const ownerAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOwnerRole(),
    ];
    const operatorManagementAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    // specs/0021-papeis-operador T010 — qualquer operador logado sabe o próprio papel (usado
    // pela web pra decidir o que mostrar na navegação, REQ-5 UX — a barreira real continua sendo
    // o 403 de cada rota de módulo).
    application.get('/restaurants/me/operators/me', ...authenticated, async (req: Request, res: Response) => {
      // specs/0254 REQ-3 — o suporte é um operador virtual (não existe no banco).
      if (req.operatorId === SUPPORT_OPERATOR_ID) {
        res.json(200, buildSupportOperator(req.restaurantId!, req.operatorEmail!));
        return;
      }
      const operator = await this.operatorRepository.findById(req.operatorId!);
      res.json(200, this.render(operator));
    });

    // Pedido explícito do usuário (follow-up) — e-mail de aviso ao operador a cada novo login na
    // retaguarda (web chama logo depois de um `signIn()`/`signInWithEmail()` bem-sucedido,
    // `AuthProvider.tsx`). Fire-and-forget (mesmo padrão de `CustomersController`, specs/0023):
    // a resposta HTTP nunca espera o envio terminar, e falha no SMTP não derruba o login real
    // (o aviso é só informativo, nunca bloqueia acesso).
    application.post(
      '/restaurants/me/operators/me/login-notification',
      ...authenticated,
      async (req: Request, res: Response) => {
        // specs/0361 REQ-10 — IP real (CF-Connecting-IP/X-Real-IP), nunca o X-Forwarded-For forjável.
        const ip = getClientIp(req);
        const userAgent = (Array.isArray(req.headers['user-agent']) ? req.headers['user-agent'][0] : req.headers['user-agent']) || 'desconhecido';
        const email = req.user!.email!;

        void this.emailService
          .send({
            to: email,
            subject: 'Novo login na sua conta BsDelivery',
            html: [
              `<p>Olá! Segue o registro de um novo login na retaguarda do BsDelivery.</p>`,
              `<p>E-mail do usuário: ${email}</p>`,
              `<p>Endereço IP: ${ip}</p>`,
              `<p>Dados do navegador: ${userAgent}</p>`,
              `<p>Se não foi você, troque sua senha o quanto antes.</p>`,
            ].join('\n'),
          })
          .catch((error) => {
            console.error(`[email] falha ao enviar aviso de novo login pra ${email}:`, error);
          });
        res.send(204);
      },
    );

    // specs/0198-rastreamento-motoboy-tempo-real REQ-1/REQ-2 — o motoboy manda a própria posição
    // periodicamente enquanto "Minhas entregas" está aberta com um pedido `saiuParaEntrega`
    // (captura e decisão de quando parar ficam no front, REQ-4/REQ-6); sempre `req.operatorId`
    // (nunca `:id` de rota — mesmo cuidado de isolamento do resto deste controller), sem
    // histórico (sobrescreve a posição anterior).
    application.patch(
      '/restaurants/me/operators/me/location',
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('motoboy'),
      async (req: Request, res: Response) => {
        const { lat, lng } = parseBody(updateOperatorLocationSchema, req.body);
        await this.operatorRepository.updateLastLocation(req.operatorId!, lat, lng);
        res.send(204);
      },
    );

    application.get('/restaurants/me/operators', ...operatorManagementAuthenticated, async (req: Request, res: Response) => {
      const operators = await this.operatorRepository.listByRestaurant(req.restaurantId!);
      // specs/0389 REQ-5 — marca os nomes repetidos cadastrados antes da regra (a página avisa e pede o ajuste).
      const duplicates = duplicateOperatorNameIds(operators);
      res.json(200, operators.map((operator) => (duplicates.has(operator.id) ? { ...operator, duplicateName: true } : operator)));
    });

    // specs/0137-papeis-garcom-motoboy REQ-6 — seletor de motoboy do pedido (`OrdersController`,
    // `ActiveOrdersPanel` na web) precisa listar operadores `motoboy`, mas quem usa esse seletor é
    // `dono`/`gerente` (não só `dono`, como a listagem completa acima) — endpoint dedicado, mais
    // estreito, em vez de abrir `GET /restaurants/me/operators` (que devolve e-mail/papel de TODOS
    // os operadores, inclusive `dono`/`financeiro`) pra `gerente`.
    //
    // (ajuste, pedido explícito do usuário) — `name` agora é `operator.name || operator.email`
    // (antes era sempre o e-mail, campo `name` não existia): mostra o nome de verdade quando
    // cadastrado, sem quebrar quem já consumia este endpoint esperando sempre uma string em
    // `name` (o seletor de motoboy de `ActiveOrdersPanel` continua funcionando sem mudar nada lá).
    // `email` também vai junto, cru, pra quem precisar mostrar os dois juntos (ex. a página
    // "Cadastro de motoboys", agora só leitura, lista operadores `motoboy`).
    // `whatsapp` (ajuste, pedido explícito do usuário) — alimenta o ícone de WhatsApp da mesma
    // página; vem cru (com DDI, igual é salvo pelo BFF em `addOperator`/`updateOperatorProfile`),
    // undefined quando o motoboy não tem WhatsApp cadastrado.
    application.get(
      '/restaurants/me/operators/motoboys',
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
      async (req: Request, res: Response) => {
        const operators = await this.operatorRepository.listByRestaurant(req.restaurantId!);
        const motoboys = operators
          .filter((operator) => operator.role === 'motoboy' && operator.isActive)
          .map((operator) => ({
            id: operator.id,
            name: operator.name || operator.email,
            email: operator.email,
            whatsapp: operator.whatsapp,
          }));
        res.json(200, motoboys);
      },
    );

    // (ajuste, pedido explícito do usuário) — equivalente ao endpoint de motoboys acima, pra
    // alimentar a página "Cadastro de garçons" (agora só leitura, lista operadores `garcom`).
    // `whatsapp` (achado real, pedido explícito do usuário) — mesmo campo genérico de
    // `RestaurantOperator` que já alimenta o ícone de WhatsApp dos motoboys acima; omitido aqui
    // de início sem motivo real (garçom também pode ter WhatsApp cadastrado).
    application.get(
      '/restaurants/me/operators/waiters',
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
      async (req: Request, res: Response) => {
        const operators = await this.operatorRepository.listByRestaurant(req.restaurantId!);
        const waiters = operators
          .filter((operator) => operator.role === 'garcom' && operator.isActive)
          .map((operator) => ({ id: operator.id, name: operator.name || operator.email, email: operator.email, whatsapp: operator.whatsapp }));
        res.json(200, waiters);
      },
    );

    application.post('/restaurants/me/operators', ...operatorManagementAuthenticated, async (req: Request, res: Response) => {
      const { email, role, name, whatsapp, photoUrl } = parseBody(addOperatorSchema, req.body);
      if (req.operatorRole === 'gerente' && role === 'dono') {
        throw new ForbiddenError('Gerentes não podem cadastrar operadores com papel de dono');
      }
      // specs/0095-isolamento-cadastro-operadores REQ-1 — um e-mail com vínculo ativo em outro
      // restaurante não pode ser adicionado aqui também (mesma regra do autocadastro, specs/0038).
      const activeElsewhere = await this.operatorRepository.findActiveByEmailInOtherRestaurant(email, req.restaurantId!);
      if (activeElsewhere) {
        throw new ConflictError('Este e-mail já está associado a outro restaurante');
      }
      await assertOperatorNameAvailable(this.operatorRepository, req.restaurantId!, name);
      const operator = await this.operatorRepository.create(req.restaurantId!, email, role, name, whatsapp, photoUrl);
      recordAudit(req, {
        area: 'operadores',
        action: 'operator.created',
        description: `Cadastrou o operador ${operatorLabel({ name, email })} como ${ROLE_LABELS[role] ?? role}`,
        target: { type: 'operator', id: operator.id, label: operatorLabel({ name, email }) },
      });
      res.json(201, operator);
    });

    application.del(
      '/restaurants/me/operators/:id',
      ...operatorManagementAuthenticated,
      async (req: Request, res: Response) => {
        const target = await this.operatorRepository.findById(req.params.id);
        if (!target || target.restaurantId !== req.restaurantId) {
          throw new NotFoundError('Operador não encontrado');
        }
        if (target.role === 'dono') {
          throw new ForbiddenError('O operador dono não pode ser removido');
        }
        if (target.isActive) {
          const activeCount = await this.operatorRepository.countActiveByRestaurant(req.restaurantId!);
          // REQ-13: nunca deixar o restaurante sem nenhum operador ativo.
          if (activeCount <= 1) {
            throw new BadRequestError('Não é possível remover o único operador ativo do restaurante');
          }
        }
        await this.operatorRepository.deactivate(target.id);
        recordAudit(req, {
          area: 'operadores',
          action: 'operator.removed',
          description: `Removeu o operador ${operatorLabel(target)} (${ROLE_LABELS[target.role] ?? target.role})`,
          target: { type: 'operator', id: target.id, label: operatorLabel(target) },
        });
        res.send(204);
      },
    );

    // specs/0021-papeis-operador REQ-8/REQ-9/T009 — troca de papel de um operador já cadastrado.
    // REQ-9: se `target` é o único `dono` ativo do restaurante e o novo papel não é mais `dono`,
    // bloqueia com 409 (nunca pode restar um restaurante sem nenhum `dono` ativo) — checado por
    // `target`, não só por "é o próprio operador logado", porque a regra é sobre o restaurante
    // nunca ficar sem dono, não sobre quem executa a ação.
    application.patch(
      '/restaurants/me/operators/:id/role',
      ...operatorManagementAuthenticated,
      async (req: Request, res: Response) => {
        const { role } = parseBody(updateOperatorRoleSchema, req.body);
        const target = await this.operatorRepository.findById(req.params.id);
        if (!target || target.restaurantId !== req.restaurantId) {
          throw new NotFoundError('Operador não encontrado');
        }
        // specs/0249 U22 — ninguém troca o próprio papel (nem se rebaixar, nem se promover); outro dono ou
        // gerente faz a troca. A web desabilita o seletor da própria linha; esta é a barreira real.
        if (target.id === req.operatorId) {
          throw new ForbiddenError('Você não pode trocar o seu próprio papel. Peça a outro dono ou gerente.');
        }
        if (
          req.operatorRole === 'gerente' &&
          (target.role === 'dono' || role === 'dono')
        ) {
          throw new ForbiddenError('Gerentes não podem alterar o papel de um dono nem promover outro operador a dono');
        }

        if (target.role === 'dono' && role !== 'dono' && target.isActive) {
          const activeOwners = await this.operatorRepository.countActiveByRestaurantAndRole(req.restaurantId!, 'dono');
          if (activeOwners <= 1) {
            throw new ConflictError('Não é possível rebaixar o único dono ativo do restaurante');
          }
        }

        await this.operatorRepository.updateRole(target.id, role);
        recordAudit(req, {
          area: 'operadores',
          action: 'operator.role_changed',
          description: `Trocou o papel do operador ${operatorLabel(target)}`,
          target: { type: 'operator', id: target.id, label: operatorLabel(target) },
          changes: diffFields({ role: ROLE_LABELS[target.role] ?? target.role }, { role: ROLE_LABELS[role] ?? role }, { role: 'Papel' }),
          onlyIfChanged: true,
        });
        const updated = await this.operatorRepository.findById(target.id);
        res.json(200, this.render(updated));
      },
    );

    application.patch(
      '/restaurants/me/operators/:id/full-access',
      ...ownerAuthenticated,
      async (req: Request, res: Response) => {
        const { hasFullAccess } = parseBody(updateOperatorFullAccessSchema, req.body);
        const target = await this.operatorRepository.findById(req.params.id);
        if (!target || target.restaurantId !== req.restaurantId) {
          throw new NotFoundError('Operador não encontrado');
        }
        if (target.role !== 'gerente') {
          throw new BadRequestError('Acesso total só pode ser concedido a um gerente');
        }
        await this.operatorRepository.updateFullAccess(target.id, hasFullAccess);
        if ((target.hasFullAccess ?? false) !== hasFullAccess) {
          recordAudit(req, {
            area: 'operadores',
            action: hasFullAccess ? 'operator.full_access_granted' : 'operator.full_access_revoked',
            description: `${hasFullAccess ? 'Concedeu' : 'Retirou'} "Acesso total" do gerente ${operatorLabel(target)}`,
            target: { type: 'operator', id: target.id, label: operatorLabel(target) },
          });
        }
        const updated = await this.operatorRepository.findById(target.id);
        res.json(200, this.render(updated));
      },
    );

    // (ajuste, pedido explícito do usuário) — editar nome/WhatsApp/foto de um operador já
    // cadastrado (ex. completar o nome de quem foi criado antes da specs/0161 exigir o campo).
    // Nunca o e-mail (pedido explícito: não pode ser alterado) — e-mail é o que casa com a conta
    // Firebase de login, mudar aqui quebraria esse vínculo sem o operador saber.
    application.patch(
      '/restaurants/me/operators/:id/profile',
      ...operatorManagementAuthenticated,
      async (req: Request, res: Response) => {
        const profile = parseBody(updateOperatorProfileSchema, req.body);
        const target = await this.operatorRepository.findById(req.params.id);
        if (!target || target.restaurantId !== req.restaurantId) {
          throw new NotFoundError('Operador não encontrado');
        }
        // Mesma proteção do papel/exclusão: gerente não edita o perfil do dono.
        if (req.operatorRole === 'gerente' && target.role === 'dono') {
          throw new ForbiddenError('Gerentes não podem editar o perfil de um dono');
        }
        await assertOperatorNameAvailable(this.operatorRepository, req.restaurantId!, profile.name, target.id);
        await this.operatorRepository.updateProfile(target.id, profile);
        recordAudit(req, {
          area: 'operadores',
          action: 'operator.profile_updated',
          description: `Editou o perfil do operador ${operatorLabel(target)}`,
          target: { type: 'operator', id: target.id, label: operatorLabel(target) },
          changes: diffFields(target as unknown as Record<string, unknown>, profile as Record<string, unknown>, {
            name: 'Nome', whatsapp: 'WhatsApp', photoUrl: 'Foto',
          }),
          onlyIfChanged: true,
        });
        const updated = await this.operatorRepository.findById(target.id);
        res.json(200, this.render(updated));
      },
    );
  }
}
