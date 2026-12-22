import type { ICustomer } from './entities/customer.entity';
import type { IOrder } from '../../orders/domain/entities/order.entity';

/**
 * specs/0229 REQ-6 (opção A, decisão do usuário 27/11/2026) — relação "cliente ↔ restaurante" sem
 * pedido: o restaurante que CRIOU o cadastro (`createdByRestaurantId`) ou que só VINCULOU um cliente
 * que já existia (`linkedRestaurantIds`, "Novo cliente"/cadastro rápido do PDV com telefone já
 * cadastrado). Vale para VER o cliente (lista, busca por telefone), nunca para editar o cadastro —
 * isso fica com `isCreatedByRestaurant`/pedidos (customers-admin). Cadastros antigos em que
 * `createdByRestaurantId` foi sobrescrito num cliente do app continuam visíveis, mas não editáveis.
 */
export function isLinkedToRestaurant(customer: ICustomer, restaurantId: string): boolean {
  return customer.createdByRestaurantId === restaurantId || (customer.linkedRestaurantIds ?? []).includes(restaurantId);
}

/** specs/0361 REQ-13 — nome mostrado quando o vínculo é antigo e não guardou o nome digitado. */
export const LINKED_CUSTOMER_FALLBACK_NAME = 'Cliente vinculado';

/**
 * specs/0361 REQ-13 — pedido feito pelo PRÓPRIO cliente, logado (app/cardápio web, `POST /orders` com o
 * uid dele): sem `source`, sem `operatorId` e fora de mesa (`orderType: 'table'`, aberta pela loja/garçom
 * sem `source`). Pedido lançado pela loja (PDV, extensão, mesa/comanda,
 * balcão) ou vindo de totem/marketplace (iFood, 99Food, Keeta, Rappi) não conta: neles quem informou o
 * telefone foi a loja (ou o marketplace), e o cadastro global achado por esse telefone não é dela.
 */
export function isOrderPlacedByCustomer(order: CustomerPlacedOrderFields): boolean {
  return !order.source && !order.operatorId && order.orderType !== 'table';
}

type CustomerPlacedOrderFields = Pick<IOrder, 'source' | 'operatorId'> & Partial<Pick<IOrder, 'orderType'>>;

/** specs/0361 REQ-13 — algum pedido desta lista foi feito pelo próprio cliente. */
export function hasOrderPlacedByCustomer(orders: CustomerPlacedOrderFields[]): boolean {
  return orders.some(isOrderPlacedByCustomer);
}

/**
 * specs/0361 REQ-13 — a loja só vê os dados do cadastro (nome, CPF, e-mail, endereços) do cliente
 * que ela criou (`createdByRestaurantId`) ou que fez pedido nela pelo app (`isOrderPlacedByCustomer`).
 * Só VINCULAR (digitar o telefone em "Novo cliente"/cadastro rápido do PDV) ou lançar uma venda com o
 * telefone dele não dá acesso: antes bastava isso para ler nome, CPF e e-mail de cliente de outra loja.
 * `customerOrderedHere` = `hasOrderPlacedByCustomer(pedidos deste cliente nesta loja)`.
 */
export function canSeeCustomerData(customer: ICustomer, restaurantId: string, customerOrderedHere: boolean): boolean {
  return customerOrderedHere || customer.createdByRestaurantId === restaurantId || customer.id === `table-customer-${restaurantId}`;
}

/** specs/0361 REQ-13 — o nome do cadastro, ou, para a loja sem acesso, o nome que ela mesma digitou. */
export function customerNameForRestaurant(customer: ICustomer, restaurantId: string, customerOrderedHere: boolean): string {
  if (canSeeCustomerData(customer, restaurantId, customerOrderedHere)) return customer.name;
  return customer.linkedRestaurantNames?.[restaurantId] || LINKED_CUSTOMER_FALLBACK_NAME;
}

/**
 * specs/0361 REQ-13 — nome do cliente mostrado num pedido da loja (quadro de pedidos, painel de
 * senhas, comprovante): o do cadastro quando o pedido foi feito pelo cliente ou o cadastro é da loja;
 * senão, o nome que a loja digitou. Telefone/CPF/e-mail do cadastro ficam de fora nesse caso.
 */
export function customerForOrderView<T extends ICustomer>(customer: T, order: CustomerPlacedOrderFields & Pick<IOrder, 'restaurantId'>): T {
  if (canSeeCustomerData(customer, order.restaurantId, isOrderPlacedByCustomer(order))) return customer;
  return {
    ...customer,
    name: customer.linkedRestaurantNames?.[order.restaurantId] || LINKED_CUSTOMER_FALLBACK_NAME,
    document: undefined,
    email: '',
  };
}
