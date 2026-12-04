import { PaymentMethod } from '../../../orders/domain/entities/order.entity';

/**
 * docs/architecture/data-model.md §CustomerSummary — não é uma entidade nova de verdade, é uma
 * **agregação** de `Customer` + `Order` escopada ao `restaurantId` do operador logado (o
 * `Customer` em si é global no sistema — a retaguarda nunca vê pedidos feitos em outro
 * restaurante, só agrega os pedidos deste). Calculada sob demanda (specs/0016-clientes-retaguarda,
 * plan.md "Decisões (ADR)"), nunca persistida.
 */
export interface ICustomerSummary {
  customerId: string;
  name: string;
  /** snapshot de `Customer.phone`, que é opcional — nem todo cliente preencheu telefone. */
  phone?: string;
  /** REQ-1 — total de pedidos feitos **neste** restaurante sem contar os cancelados (QA B11);
   * pedido em andamento conta. */
  totalOrders: number;
  /** REQ-1 — soma de `Order.total` **neste** restaurante, sem os cancelados (QA B11). */
  totalSpent: number;
  /** specs/0016 REQ-5 (QA B16) — quando há mais de um cadastro com o mesmo telefone, todos os ids (a linha soma os
   * pedidos deles). `customerId` é o do cadastro com o pedido mais recente. Ausente com um cadastro só. */
  mergedCustomerIds?: string[];
  /** Data do último pedido feito, inclusive se foi cancelado. */
  lastOrderAt?: string;
  /**
   * specs/0171-meios-pagamento-por-cliente — snapshot de `Customer.allowedPaymentMethods`,
   * exposto aqui pra `CustomerDetailPage` não precisar de uma segunda chamada só pra ler o estado
   * atual da restrição (a mesma lista já alimenta a tela de detalhe via `useCustomerSummaries`).
   * Editado por outra rota (`CustomerPaymentMethodsController`), nunca por este agregado.
   */
  allowedPaymentMethods?: PaymentMethod[] | null;
}
