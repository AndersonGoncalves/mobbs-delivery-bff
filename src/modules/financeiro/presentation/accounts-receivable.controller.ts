import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { resolvePagination } from '../../../shared/http/pagination';
import { toInclusiveEndDate } from '../../../shared/utils/inclusive-end-date';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { IAccountReceivableRepository } from '../domain/repositories/account-receivable.repository.interface';
import type { IAccountReceivable } from '../domain/entities/account.entity';
import type { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { ICashRegisterRepository } from '../domain/repositories/cash-register.repository.interface';
import { accountListQuerySchema, markAccountReceivablePaidSchema, saveAccountReceivableSchema } from './financeiro.schemas';
import { AuditFieldSpec, diffFields, formatAuditValue, recordAudit } from '../../audit-log/domain/audit-recorder';
import { cashMovementOperatorFrom } from '../domain/cash-movement-operator';

/** specs/0241 — rótulos dos campos de um título a receber no registro de atividades. */
const ACCOUNT_RECEIVABLE_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  description: 'Descrição',
  customerId: 'Cliente',
  issueDate: 'Emissão',
  dueDate: 'Vencimento',
  value: { label: 'Valor', format: 'money' },
};

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0014-financeiro REQ-3 — mesma forma de `AccountsPayableController`, pra recebimentos.
 *
 * Pedido explícito do usuário — `affectsCashRegister` (default `true` quando omitido) no corpo de
 * `.../receive`: mesma regra de `AccountsPayableController` (ver comentário lá), só que lança uma
 * entrada manual no Caixa em vez de saída.
 */
export class AccountsReceivableController extends BaseRouter {
  constructor(
    private readonly accountReceivableRepository: IAccountReceivableRepository,
    private readonly cashRegisterRepository: ICashRegisterRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    /** specs/0273 — cliente opcional do título: valida que existe e devolve o nome na lista. */
    private readonly customerRepository?: ICustomerRepository,
  ) {
    super();
  }

  /** specs/0273 REQ-4 — `customerName` em cada título com cliente (relatório e lista). */
  private async withCustomerNames(accounts: IAccountReceivable[]): Promise<Array<IAccountReceivable & { customerName?: string }>> {
    const ids = [...new Set(accounts.map((account) => account.customerId).filter((id): id is string => Boolean(id)))];
    if (!this.customerRepository || ids.length === 0) return accounts;
    const names = new Map((await this.customerRepository.findManyByIds(ids)).map((customer) => [customer.id, customer.name]));
    return accounts.map((account) => (account.customerId && names.has(account.customerId) ? { ...account, customerName: names.get(account.customerId) } : account));
  }

  /** specs/0273 REQ-3 — o cliente informado precisa existir. */
  private async assertCustomerExists(customerId?: string): Promise<void> {
    if (!customerId || !this.customerRepository) return;
    if (!(await this.customerRepository.findById(customerId))) throw new BadRequestError('Cliente não encontrado');
  }

  initializeRoutes(application: Server): void {
    // Contas a receber: dono e gerente.
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    // AC-3
    // Achado de performance da auditoria pré-produção (31/10/2026) — `from`/`to` opcionais
    // (ver `accountListQuerySchema`); sem eles, `listByRestaurant` já aplica um default que
    // evita carregar o histórico inteiro de anos.
    // Achado de auditoria pré-produção (31/10/2026) — "listas sem paginação em financeiro,
    // clientes e estoque": mesmo padrão de `AccountsPayableController`.
    application.get('/restaurants/me/accounts-receivable', ...authenticated, async (req: Request, res: Response) => {
      const query = parseBody(accountListQuerySchema, req.query ?? {});
      const filters = {
        from: query.from ? new Date(query.from) : undefined,
        // specs/0231 — `to` inclusivo: data pura vira o fim daquele dia (ver `toInclusiveEndDate`).
        to: query.to ? toInclusiveEndDate(query.to) : undefined,
        search: query.search,
        status: query.status,
      };
      const pagination = resolvePagination(query);
      if (!pagination) {
        res.json(200, await this.withCustomerNames(await this.accountReceivableRepository.listByRestaurant(req.restaurantId!, filters)));
        return;
      }
      const { items, total } = await this.accountReceivableRepository.listByRestaurantPage(req.restaurantId!, pagination, filters);
      res.header('X-Total-Count', String(total));
      res.json(200, await this.withCustomerNames(items));
    });

    // AC-3
    application.post('/restaurants/me/accounts-receivable', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(saveAccountReceivableSchema, req.body);
      await this.assertCustomerExists(payload.customerId);
      const account = await this.accountReceivableRepository.create(req.restaurantId!, payload);
      // specs/0241 REQ-1.
      recordAudit(req, {
        area: 'financeiro',
        action: 'accounts_receivable.created',
        description: `Cadastrou a conta a receber "${account.description}" (${formatAuditValue(account.value, 'money')})`,
        target: { type: 'account_receivable', id: account.id, label: account.description },
      });
      res.json(201, account);
    });

    // REQ-3 (editar)
    application.put(
      '/restaurants/me/accounts-receivable/:id',
      ...authenticated,
      async (req: Request, res: Response) => {
        const payload = parseBody(saveAccountReceivableSchema, req.body);
        await this.assertCustomerExists(payload.customerId);
        const before = await this.findOwnedAccount(req.params.id, req.restaurantId!);
        const account = await this.accountReceivableRepository.update(req.params.id, payload);
        // specs/0241 REQ-1/REQ-5 — só os campos que mudaram; sem mudança, sem registro.
        recordAudit(req, {
          area: 'financeiro',
          action: 'accounts_receivable.updated',
          description: `Editou a conta a receber "${account.description}"`,
          target: { type: 'account_receivable', id: account.id, label: account.description },
          changes: diffFields(before as unknown as Record<string, unknown>, payload, ACCOUNT_RECEIVABLE_AUDIT_FIELDS),
          onlyIfChanged: true,
        });
        res.json(200, account);
      },
    );

    // REQ-3 (marcar como recebido, mesma lógica de REQ-2)
    application.patch(
      '/restaurants/me/accounts-receivable/:id/receive',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { receivedValue, receivedAt, affectsCashRegister, paymentMethod } = parseBody(markAccountReceivablePaidSchema, req.body);
        const existingAccount = await this.findOwnedAccount(req.params.id, req.restaurantId!);
        const account = await this.accountReceivableRepository.markAsReceived(
          req.params.id,
          receivedValue,
          receivedAt ? new Date(receivedAt) : new Date(),
        );
        if (affectsCashRegister ?? true) {
          const session = await this.cashRegisterRepository.findOpenSessionByRestaurant(req.restaurantId!);
          if (session) {
            await this.cashRegisterRepository.addMovement(session.id, {
              type: 'entrada',
              amount: receivedValue,
              description: `Recebimento: ${existingAccount.description}`,
              paymentMethod: paymentMethod ?? 'cash',
              operator: cashMovementOperatorFrom(req),
            });
          }
        }
        // specs/0241 REQ-1.
        recordAudit(req, {
          area: 'financeiro',
          action: 'accounts_receivable.received',
          description: `Recebeu a conta "${existingAccount.description}" (${formatAuditValue(receivedValue, 'money')})`,
          target: { type: 'account_receivable', id: existingAccount.id, label: existingAccount.description },
        });
        res.json(200, account);
      },
    );

    // specs/0242 REQ-3/REQ-4 — exclui só conta em aberto (paga/recebida tem efeito no caixa e no histórico).
    application.del(
      '/restaurants/me/accounts-receivable/:id',
      ...authenticated,
      async (req: Request, res: Response) => {
        const account = await this.findOwnedAccount(req.params.id, req.restaurantId!);
        if (account.status !== 'aberto' || !(await this.accountReceivableRepository.deleteIfOpen(account.id))) {
          throw new ConflictError('Só é possível excluir conta em aberto');
        }
        recordAudit(req, {
          area: 'financeiro',
          action: 'accounts_receivable.deleted',
          description: `Excluiu a conta a receber "${account.description}" (${formatAuditValue(account.value, 'money')}, venc. ${new Date(account.dueDate).toLocaleDateString('pt-BR', { timeZone: 'UTC' })})`,
          target: { type: 'accounts_receivable', id: account.id, label: account.description },
        });
        res.send(204);
      },
    );
  }

  private async findOwnedAccount(id: string, restaurantId: string) {
    const account = await this.accountReceivableRepository.findById(id);
    if (!account || account.restaurantId !== restaurantId) {
      throw new NotFoundError('Título a receber não encontrado');
    }
    return account;
  }
}
