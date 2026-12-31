import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { resolvePagination } from '../../../shared/http/pagination';
import { toInclusiveEndDate } from '../../../shared/utils/inclusive-end-date';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { IAccountPayableRepository } from '../domain/repositories/account-payable.repository.interface';
import type { IAccountPayable } from '../domain/entities/account.entity';
import type { ISupplierRepository } from '../../suppliers/domain/repositories/supplier.repository.interface';
import { ICashRegisterRepository } from '../domain/repositories/cash-register.repository.interface';
import { accountListQuerySchema, markAccountPayablePaidSchema, saveAccountPayableSchema } from './financeiro.schemas';
import { AuditFieldSpec, diffFields, formatAuditValue, recordAudit } from '../../audit-log/domain/audit-recorder';
import { cashMovementOperatorFrom } from '../domain/cash-movement-operator';

/** specs/0241 — rótulos dos campos de um título a pagar no registro de atividades. */
const ACCOUNT_PAYABLE_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  description: 'Descrição',
  supplierId: 'Fornecedor',
  issueDate: 'Emissão',
  dueDate: 'Vencimento',
  value: { label: 'Valor', format: 'money' },
};

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0014-financeiro REQ-1/REQ-2 — títulos a pagar do restaurante do operador logado, mesmo
 * padrão de isolamento de `restaurants.me.*` (`restaurantOperatorMiddleware`, injetado por fora,
 * ver `main.ts`) já usado em `raw-materials`/`orders`.
 *
 * Pedido explícito do usuário — `affectsCashRegister` (default `true` quando omitido) no corpo de
 * `.../pay`: quando `true` e existe uma sessão de caixa aberta, lança uma saída manual no Caixa
 * (mesmo `ICashRegisterRepository.addMovement` usado pelo lançamento manual de
 * `CashRegisterController`); quando `false`, ou sem sessão aberta, só marca o título como pago,
 * sem tocar no caixa (nunca força abertura de sessão).
 */
export class AccountsPayableController extends BaseRouter {
  constructor(
    private readonly accountPayableRepository: IAccountPayableRepository,
    private readonly cashRegisterRepository: ICashRegisterRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    /** specs/0273 — fornecedor opcional do título: valida que é do restaurante e devolve o nome na lista. */
    private readonly supplierRepository?: ISupplierRepository,
  ) {
    super();
  }

  /** specs/0273 REQ-2 — `supplierName` em cada título com fornecedor (relatório e lista). */
  private async withSupplierNames(restaurantId: string, accounts: IAccountPayable[]): Promise<Array<IAccountPayable & { supplierName?: string }>> {
    if (!this.supplierRepository || !accounts.some((account) => account.supplierId)) return accounts;
    const names = new Map((await this.supplierRepository.listByRestaurant(restaurantId)).map((supplier) => [supplier.id, supplier.name]));
    return accounts.map((account) => (account.supplierId && names.has(account.supplierId) ? { ...account, supplierName: names.get(account.supplierId) } : account));
  }

  /** specs/0273 REQ-1 — só fornecedor deste restaurante. */
  private async assertOwnSupplier(restaurantId: string, supplierId?: string): Promise<void> {
    if (!supplierId || !this.supplierRepository) return;
    const supplier = await this.supplierRepository.findById(supplierId);
    if (!supplier || supplier.restaurantId !== restaurantId) throw new BadRequestError('Fornecedor não encontrado');
  }

  initializeRoutes(application: Server): void {
    // Contas a pagar: dono e gerente.
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    // AC-1
    // Achado de performance da auditoria pré-produção (31/10/2026) — `from`/`to` opcionais
    // (ver `accountListQuerySchema`); sem eles, `listByRestaurant` já aplica um default que
    // evita carregar o histórico inteiro de anos.
    // Achado de auditoria pré-produção (31/10/2026) — "listas sem paginação em financeiro,
    // clientes e estoque": `page`/`pageSize` OPCIONAIS (ver `resolvePagination`), mesmo padrão
    // de `/restaurants/me/products` — omitidos, devolve a lista inteira (já limitada pelo
    // default de `buildAccountListQuery`) exatamente como antes; informados, pagina de verdade
    // e o total real vai no header `X-Total-Count`.
    application.get('/restaurants/me/accounts-payable', ...authenticated, async (req: Request, res: Response) => {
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
        res.json(200, await this.withSupplierNames(req.restaurantId!, await this.accountPayableRepository.listByRestaurant(req.restaurantId!, filters)));
        return;
      }
      const { items, total } = await this.accountPayableRepository.listByRestaurantPage(req.restaurantId!, pagination, filters);
      res.header('X-Total-Count', String(total));
      res.json(200, await this.withSupplierNames(req.restaurantId!, items));
    });

    // AC-1
    application.post('/restaurants/me/accounts-payable', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(saveAccountPayableSchema, req.body);
      await this.assertOwnSupplier(req.restaurantId!, payload.supplierId);
      const account = await this.accountPayableRepository.create(req.restaurantId!, payload);
      // specs/0241 REQ-1.
      recordAudit(req, {
        area: 'financeiro',
        action: 'accounts_payable.created',
        description: `Cadastrou a conta a pagar "${account.description}" (${formatAuditValue(account.value, 'money')})`,
        target: { type: 'account_payable', id: account.id, label: account.description },
      });
      res.json(201, account);
    });

    // REQ-1 (editar)
    application.put(
      '/restaurants/me/accounts-payable/:id',
      ...authenticated,
      async (req: Request, res: Response) => {
        const payload = parseBody(saveAccountPayableSchema, req.body);
        await this.assertOwnSupplier(req.restaurantId!, payload.supplierId);
        const before = await this.findOwnedAccount(req.params.id, req.restaurantId!);
        const account = await this.accountPayableRepository.update(req.params.id, payload);
        // specs/0241 REQ-1/REQ-5 — só os campos que mudaram; sem mudança, sem registro.
        recordAudit(req, {
          area: 'financeiro',
          action: 'accounts_payable.updated',
          description: `Editou a conta a pagar "${account.description}"`,
          target: { type: 'account_payable', id: account.id, label: account.description },
          changes: diffFields(before as unknown as Record<string, unknown>, payload, ACCOUNT_PAYABLE_AUDIT_FIELDS),
          onlyIfChanged: true,
        });
        res.json(200, account);
      },
    );

    // AC-2
    application.patch(
      '/restaurants/me/accounts-payable/:id/pay',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { paidValue, paidAt, affectsCashRegister, paymentMethod } = parseBody(markAccountPayablePaidSchema, req.body);
        const existingAccount = await this.findOwnedAccount(req.params.id, req.restaurantId!);
        const account = await this.accountPayableRepository.markAsPaid(
          req.params.id,
          paidValue,
          paidAt ? new Date(paidAt) : new Date(),
        );
        if (affectsCashRegister ?? true) {
          const session = await this.cashRegisterRepository.findOpenSessionByRestaurant(req.restaurantId!);
          if (session) {
            await this.cashRegisterRepository.addMovement(session.id, {
              type: 'saida',
              amount: paidValue,
              description: `Pagamento: ${existingAccount.description}`,
              paymentMethod: paymentMethod ?? 'cash',
              operator: cashMovementOperatorFrom(req),
            });
          }
        }
        // specs/0241 REQ-1.
        recordAudit(req, {
          area: 'financeiro',
          action: 'accounts_payable.paid',
          description: `Pagou a conta "${existingAccount.description}" (${formatAuditValue(paidValue, 'money')})`,
          target: { type: 'account_payable', id: existingAccount.id, label: existingAccount.description },
        });
        res.json(200, account);
      },
    );

    // specs/0242 REQ-3/REQ-4 — exclui só conta em aberto (paga/recebida tem efeito no caixa e no histórico).
    application.del(
      '/restaurants/me/accounts-payable/:id',
      ...authenticated,
      async (req: Request, res: Response) => {
        const account = await this.findOwnedAccount(req.params.id, req.restaurantId!);
        if (account.status !== 'aberto' || !(await this.accountPayableRepository.deleteIfOpen(account.id))) {
          throw new ConflictError('Só é possível excluir conta em aberto');
        }
        recordAudit(req, {
          area: 'financeiro',
          action: 'accounts_payable.deleted',
          description: `Excluiu a conta a pagar "${account.description}" (${formatAuditValue(account.value, 'money')}, venc. ${new Date(account.dueDate).toLocaleDateString('pt-BR', { timeZone: 'UTC' })})`,
          target: { type: 'accounts_payable', id: account.id, label: account.description },
        });
        res.send(204);
      },
    );
  }

  private async findOwnedAccount(id: string, restaurantId: string) {
    const account = await this.accountPayableRepository.findById(id);
    if (!account || account.restaurantId !== restaurantId) {
      throw new NotFoundError('Título a pagar não encontrado');
    }
    return account;
  }
}
