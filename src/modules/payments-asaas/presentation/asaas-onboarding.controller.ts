import { randomBytes } from 'crypto';
import type { Request, Response, Server } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole, requireOwnerRole } from '../../../shared/http/require-operator-role.middleware';
import { environment } from '../../../shared/config/environment';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import { AsaasClient } from '../infra/asaas-client';
import { formatAuditValue, recordAudit } from '../../audit-log/domain/audit-recorder';
import { maskPixKey } from '../../referrals/domain/pix-key';
import { createAsaasSubaccountSchema, reconnectAsaasSubaccountSchema, savePixTransferKeySchema } from './asaas-onboarding.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0101-integracao-asaas (fase 1) — cadastro da subconta Asaas de um restaurante (KYC),
 * restrito a dono/gerente (mesma restrição de `/settings/*`). A chave da subconta
 * (`accessToken.apiKey`) só vem UMA VEZ na resposta do Asaas — por isso é persistida aqui dentro,
 * nunca devolvida de volta pra retaguarda (mesmo cuidado de `autoPrintApiKey`/
 * `paymentWebhookApiKey`).
 */
export class AsaasOnboardingController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    // specs/0201-controle-integracoes-cnpj-plataforma — opcional só pra não quebrar composição/
    // testes existentes que não injetam; em produção é sempre passado (ver main.ts).
    private readonly platformConfigRepository?: IPlatformConfigRepository,
  ) {
    super();
  }

  // specs/0209-desacoplar-integracoes-cnpj-plataforma (substitui specs/0201 REQ-2/ADR-1) — defesa
  // em profundidade: o switch (agora próprio do Asaas, independente do Mercado Pago) também
  // bloqueia aqui, não só esconde o menu na UI.
  private async assertAsaasIntegrationEnabled(): Promise<void> {
    if (this.platformConfigRepository && !(await this.platformConfigRepository.isAsaasIntegrationEnabled())) {
      throw new ForbiddenError('Integração com Asaas (subconta) indisponível no momento');
    }
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono'),
    ];

    application.post('/restaurants/me/asaas/subaccount', ...operatorAuthenticated, async (req: Request, res: Response) => {
      await this.assertAsaasIntegrationEnabled();
      const input = parseBody(createAsaasSubaccountSchema, req.body);

      // Achado real (pedido explícito do usuário) — se já existe uma subconta vinculada antes
      // (mesmo que "desvinculada" agora), reconecta sem chamar o Asaas de novo: tentar CRIAR
      // outra com o mesmo CPF/e-mail falharia com "já está em uso" — a subconta antiga nunca é
      // apagada no Asaas quando o operador desvincula (ver `disconnectAsaasSubaccount`). Salva
      // `input` como `asaasSubaccountData` mesmo nesse caminho — necessário pra restaurantes
      // vinculados ANTES desse campo existir (nunca tiveram `asaasSubaccountData` salvo) e,
      // de qualquer forma, reflete o que o operador acabou de digitar/conferir na tela.
      const existing = await this.restaurantRepository.findById(req.restaurantId!);
      if (existing?.asaasAccountId) {
        await this.restaurantRepository.reactivateAsaasSubaccount(req.restaurantId!, input);
        res.json(200, { onlinePaymentsEnabled: true, asaasAccountId: existing.asaasAccountId });
        return;
      }

      if (!environment.asaas.apiKey) {
        throw new Error('ASAAS_API_KEY não configurada — cobrança via Asaas indisponível até a chave da conta mãe ser definida.');
      }

      const webhookToken = randomBytes(24).toString('hex');
      const webhookUrl = `${environment.server.publicBaseUrl}/webhooks/asaas/${req.restaurantId}`;

      const platformClient = new AsaasClient(environment.asaas.apiKey, environment.asaas.baseUrl);
      const subaccount = await platformClient.createSubaccount(input, webhookUrl, webhookToken);

      await this.restaurantRepository.saveAsaasSubaccount(req.restaurantId!, {
        asaasAccountId: subaccount.id,
        asaasWalletId: subaccount.walletId,
        asaasApiKey: subaccount.apiKey,
        asaasWebhookToken: webhookToken,
        subaccountData: input,
      });

      // Nunca devolve `asaasApiKey`/`webhookToken` — só confirmação de que a subconta existe.
      res.json(200, { onlinePaymentsEnabled: true, asaasAccountId: subaccount.id });
    });

    // Pedido explícito do usuário (follow-up) — "desvincular", mesmo padrão de
    // `DELETE /restaurants/me/whatsapp`: só pausa (ver `disconnectAsaasSubaccount` — NÃO apaga
    // credenciais), sem chamar o Asaas pra apagar nada lá (a subconta continua existindo lá, só
    // paramos de usá-la).
    application.del('/restaurants/me/asaas/subaccount', ...operatorAuthenticated, async (req: Request, res: Response) => {
      await this.restaurantRepository.disconnectAsaasSubaccount(req.restaurantId!);
      res.send(204);
    });

    // Pedido explícito do usuário (follow-up) — "esquecer" a subconta ATIVA (diferente de
    // desvincular, que mantém tudo pronto pra reconectar a MESMA subconta): deixa o formulário
    // em branco pra vincular uma conta Asaas diferente. Os dados não se perdem — são arquivados
    // em `previousAsaasSubaccounts`, restauráveis depois via `.../reconnect`.
    application.del('/restaurants/me/asaas/subaccount/forget', ...operatorAuthenticated, async (req: Request, res: Response) => {
      await this.restaurantRepository.forgetAsaasSubaccount(req.restaurantId!);
      res.send(204);
    });

    // Pedido explícito do usuário (follow-up) — restaura uma subconta arquivada por
    // `forgetAsaasSubaccount` (`previousAsaasSubaccounts`) de volta aos campos ativos, sem
    // chamar o Asaas de novo (mesmo espírito de "Reativar" sobre `disconnectAsaasSubaccount`).
    application.post('/restaurants/me/asaas/subaccount/reconnect', ...operatorAuthenticated, async (req: Request, res: Response) => {
      await this.assertAsaasIntegrationEnabled();
      const { asaasAccountId } = parseBody(reconnectAsaasSubaccountSchema, req.body);
      await this.restaurantRepository.reconnectPreviousAsaasSubaccount(req.restaurantId!, asaasAccountId);
      res.json(200, { onlinePaymentsEnabled: true, asaasAccountId });
    });

    // specs/0101-integracao-asaas (fase 2, REQ-7) — saldo/repasses são dado financeiro, mesmo
    // critério de acesso de Caixa/relatórios (`CAIXA_ROLES` na web: dono/gerente/financeiro),
    // mais largo que o KYC de cadastrar a subconta (só dono/gerente, acima).
    const financialAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];

    application.get('/restaurants/me/asaas/balance', ...financialAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant?.asaasApiKey) {
        res.json(200, { balance: null });
        return;
      }
      const client = new AsaasClient(restaurant.asaasApiKey, environment.asaas.baseUrl);
      const { balance } = await client.getBalance();
      res.json(200, { balance });
    });

    application.get('/restaurants/me/asaas/transfers', ...financialAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant?.asaasApiKey) {
        res.json(200, { transfers: [] });
        return;
      }
      const client = new AsaasClient(restaurant.asaasApiKey, environment.asaas.baseUrl);
      const transfers = await client.listTransfers();
      res.json(200, { transfers });
    });

    // specs/0361 REQ-18 — `requireOwnerRole` (e não `requireOperatorRole('dono')`, que deixa passar o Gerente com
    // acesso total): só o Dono mexe em para onde e quando o dinheiro da subconta sai.
    const ownerAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOwnerRole(),
    ];

    // specs/0194-ajustes-menu-ajuda-assinatura-estoque REQ-10 — chave Pix de destino do repasse.
    // specs/0361 REQ-18 — trocar a chave para onde o dinheiro vai é só do Dono (Gerente/Financeiro → 403),
    // com registro em "Atividades" (chave mascarada).
    application.post('/restaurants/me/asaas/transfer-pix-key', ...ownerAuthenticated, async (req: Request, res: Response) => {
      const { pixAddressKey, pixAddressKeyType } = parseBody(savePixTransferKeySchema, req.body);
      const previous = await this.restaurantRepository.findById(req.restaurantId!);
      await this.restaurantRepository.updateProfile(req.restaurantId!, {
        asaasTransferPixKey: pixAddressKey,
        asaasTransferPixKeyType: pixAddressKeyType,
      });
      recordAudit(req, {
        area: 'financeiro',
        action: 'asaas.transfer_pix_key_changed',
        description: `Trocou a chave Pix de repasse do Asaas para ${maskPixKey(pixAddressKey)} (${pixAddressKeyType})`,
        changes: [{
          field: 'asaasTransferPixKey',
          label: 'Chave Pix de repasse',
          from: previous?.asaasTransferPixKey ? maskPixKey(previous.asaasTransferPixKey) : '—',
          to: maskPixKey(pixAddressKey),
        }],
      });
      res.json(200, { asaasTransferPixKey: pixAddressKey, asaasTransferPixKeyType: pixAddressKeyType });
    });

    // specs/0194-ajustes-menu-ajuda-assinatura-estoque REQ-10 — repassa SEMPRE o saldo total
    // disponível no momento (sem valor informado pelo operador, decisão confirmada com o usuário)
    // pra chave Pix já cadastrada acima.
    // specs/0361 REQ-18 — só do Dono, com registro do valor e da chave (mascarada).
    application.post('/restaurants/me/asaas/transfer', ...ownerAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant?.asaasApiKey) {
        throw new Error('Subconta Asaas não conectada — conecte em Integrações > Asaas antes de transferir.');
      }
      if (!restaurant.asaasTransferPixKey || !restaurant.asaasTransferPixKeyType) {
        throw new Error('Cadastre a chave Pix de destino antes de transferir o saldo.');
      }
      const client = new AsaasClient(restaurant.asaasApiKey, environment.asaas.baseUrl);
      const { balance } = await client.getBalance();
      if (!balance || balance <= 0) {
        throw new Error('Saldo disponível insuficiente pra transferir.');
      }
      const transfer = await client.createTransfer(balance, restaurant.asaasTransferPixKey, restaurant.asaasTransferPixKeyType);
      recordAudit(req, {
        area: 'financeiro',
        action: 'asaas.transfer_requested',
        description: `Transferiu ${formatAuditValue(balance, 'money')} do Asaas para a chave Pix ${maskPixKey(restaurant.asaasTransferPixKey)}`,
      });
      res.json(200, { transfer });
    });
  }
}
