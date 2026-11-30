import type { IBillingPayer, IBillingPayerAddress } from '../entities/billing-payer.entity';
import type { IBillingPayerRepository } from '../repositories/billing-payer.repository.interface';

export interface PlatformAsaasCustomerDetails {
  email: string;
  mobilePhone: string;
  postalCode: string;
  address: string;
  addressNumber: string;
  province: string;
}

export interface PlatformAsaasCustomerClient {
  createCustomer(name: string, cpfCnpj: string, details?: PlatformAsaasCustomerDetails): Promise<{ id: string }>;
  updateCustomer(customerId: string, name: string, cpfCnpj: string, details?: PlatformAsaasCustomerDetails): Promise<void>;
}

function toAsaasDetails(input: CompletePayerInput): PlatformAsaasCustomerDetails {
  return {
    email: input.email,
    mobilePhone: input.phone,
    postalCode: input.address.zipCode,
    address: input.address.street,
    addressNumber: input.address.number,
    province: input.address.neighborhood,
  };
}

export interface CompletePayerInput {
  legalName: string;
  document: string;
  email: string;
  phone: string;
  address: IBillingPayerAddress;
}

/**
 * specs/0175-cobranca-assinatura-asaas REQ-1/REQ-3/REQ-4 — cadastra/reusa o restaurante como
 * CLIENTE (`customer`) da conta Asaas da plataforma. Validação de campos exigidos (nome/CPF-CNPJ/
 * demais) fica na presentation (schema zod, mesmo padrão de `createAsaasSubaccountSchema`,
 * specs/0101) — por isso aqui `input` já chega completo/válido.
 *
 * REQ-3 — "falha do Asaas não deve... duplicar": se já existe um `IBillingPayer` local, reusa o
 * `asaasCustomerId` já persistido, nunca chama `createCustomer` de novo. Limitação conhecida e
 * aceita (documentada, não escondida): se a criação no Asaas tiver sucesso mas a gravação LOCAL
 * falhar ANTES de persistir (janela estreita, sem solução limpa — o Asaas não oferece busca de
 * cliente por referência externa, diferente de pagamento/`findPaymentByExternalReference`), uma
 * retentativa cria um 2º cliente órfão no Asaas — inofensivo (não duplica cobrança nem bloqueia),
 * só uma sobra de dado lá, fora do escopo resolver sem esse recurso do provedor.
 */
export class BillingPayerService {
  constructor(
    private readonly deps: {
      billingPayerRepository: IBillingPayerRepository;
      asaasClient: PlatformAsaasCustomerClient;
    },
  ) {}

  async completePayer(restaurantId: string, input: CompletePayerInput, now: Date): Promise<IBillingPayer> {
    const existing = await this.deps.billingPayerRepository.findByRestaurantId(restaurantId);
    // specs/0175 T060 — já existe cliente no Asaas: "Alterar dados" atualiza ele lá ANTES de gravar
    // aqui (se o Asaas recusar, nada muda localmente). Antes só nome/documento iam ao Asaas, na criação.
    const details = toAsaasDetails(input);
    let asaasCustomerId: string;
    if (existing?.asaasCustomerId) {
      await this.deps.asaasClient.updateCustomer(existing.asaasCustomerId, input.legalName, input.document, details);
      asaasCustomerId = existing.asaasCustomerId;
    } else {
      asaasCustomerId = (await this.deps.asaasClient.createCustomer(input.legalName, input.document, details)).id;
    }

    return this.deps.billingPayerRepository.save(restaurantId, {
      asaasCustomerId,
      legalName: input.legalName,
      document: input.document,
      email: input.email,
      phone: input.phone,
      address: input.address,
      completedAt: now,
    });
  }
}
