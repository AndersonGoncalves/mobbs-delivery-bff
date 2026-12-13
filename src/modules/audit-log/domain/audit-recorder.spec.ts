import type { Request } from 'restify';

import { configureAuditRecorder, diffFields, formatAuditValue, recordAudit } from './audit-recorder';
import { RESTAURANT_AUDIT_FIELDS } from '../../restaurants/presentation/restaurant-audit-fields';
import { AUDIT_EVENT_RETENTION_SECONDS } from '../infra/models/audit-event.mongoose.model';

// specs/0241 — núcleo do registro de atividades.
describe('audit-recorder (specs/0241)', () => {
  const operatorReq = {
    restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'financeiro', operatorName: 'Caixa Ana', operatorEmail: 'ana@x.com',
  } as unknown as Request;

  afterEach(() => configureAuditRecorder(null));

  it('REQ-1: grava autor (id, nome, e-mail, papel), área, ação, descrição, alvo e motivo', () => {
    const create = jest.fn().mockResolvedValue(undefined);
    configureAuditRecorder({ create, list: jest.fn() });

    recordAudit(operatorReq, {
      area: 'pedidos', action: 'order.cancelled', description: 'Cancelou o pedido #45',
      target: { type: 'order', id: 'o-45', label: 'Pedido #45' }, reason: 'cliente desistiu',
    });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      restaurantId: 'r-1',
      actor: { operatorId: 'op-1', name: 'Caixa Ana', email: 'ana@x.com', role: 'financeiro' },
      area: 'pedidos', action: 'order.cancelled', description: 'Cancelou o pedido #45',
      target: { type: 'order', id: 'o-45', label: 'Pedido #45' }, reason: 'cliente desistiu',
      occurredAt: expect.any(Date),
    }));
  });

  it('REQ-3/AC-5: falha ao gravar não lança (só vai pro log)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    configureAuditRecorder({ create: jest.fn().mockRejectedValue(new Error('mongo fora')), list: jest.fn() });

    expect(() => recordAudit(operatorReq, { area: 'caixa', action: 'x', description: 'y' })).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('REQ-5/AC-6: edição sem campo alterado não grava; sem operador (cliente/webhook) também não', () => {
    const create = jest.fn().mockResolvedValue(undefined);
    configureAuditRecorder({ create, list: jest.fn() });

    recordAudit(operatorReq, { area: 'configuracoes', action: 'x', description: 'y', changes: [], onlyIfChanged: true });
    recordAudit({ restaurantId: 'r-1' } as unknown as Request, { area: 'pedidos', action: 'x', description: 'y' });

    expect(create).not.toHaveBeenCalled();
  });

  it('sem recorder configurado (testes de controller) não faz nada', () => {
    expect(() => recordAudit(operatorReq, { area: 'caixa', action: 'x', description: 'y' })).not.toThrow();
  });

  it('diffFields: só campos alterados, com rótulo e formato; ignora segredos (REQ-4)', () => {
    const changes = diffFields(
      { pixKey: 'dono@pix.com', minimumOrderValue: 20, name: 'Loja', autoPrintApiKey: 'abc', stockControlEnabled: true },
      { pixKey: 'gerente@pix.com', minimumOrderValue: 20, name: 'Loja', autoPrintApiKey: 'xyz', mercadoPagoAccessToken: 't', stockControlEnabled: false },
      { pixKey: 'Chave Pix', minimumOrderValue: { label: 'Pedido mínimo', format: 'money' }, stockControlEnabled: 'Controle de estoque' },
    );
    expect(changes).toEqual([
      { field: 'pixKey', label: 'Chave Pix', from: 'dono@pix.com', to: 'gerente@pix.com' },
      { field: 'stockControlEnabled', label: 'Controle de estoque', from: 'Ligado', to: 'Desligado' },
    ]);
  });

  it('formatAuditValue: moeda, centavos, percentual, vazio e texto longo', () => {
    expect(formatAuditValue(40, 'money')).toBe('R$ 40,00');
    expect(formatAuditValue(3500, 'moneyCents')).toBe('R$ 35,00');
    expect(formatAuditValue(5, 'percent')).toBe('5%');
    expect(formatAuditValue('')).toBe('(vazio)');
    expect(formatAuditValue('x'.repeat(300))).toHaveLength(200);
  });
});

// specs/0241 REQ-6 (ajuste 02/12/2026) — retenção de 2 meses.
describe('retenção do registro de atividades', () => {
  it('REQ-6: os registros expiram em 60 dias', () => {
    expect(AUDIT_EVENT_RETENTION_SECONDS).toBe(60 * 24 * 60 * 60);
  });
});

describe('specs/0306 REQ-3 — valores fixos com o texto da tela', () => {
  it('AC-3: fechamento do caixa manual → automático sai como na tela', () => {
    const changes = diffFields({ cashRegisterAutoCloseMode: 'manual' }, { cashRegisterAutoCloseMode: 'automatic' }, RESTAURANT_AUDIT_FIELDS);
    expect(changes).toEqual([
      { field: 'cashRegisterAutoCloseMode', label: 'Fechamento do caixa', from: 'Fechar manualmente', to: 'Fechar automaticamente' },
    ]);
  });

  it('listas traduzem cada item; valor fora do mapa sai como está', () => {
    const changes = diffFields(
      { acceptedPaymentMethods: ['pix'], orderTypes: ['delivery'] },
      { acceptedPaymentMethods: ['pix', 'cash', 'novoMetodo'], orderTypes: ['delivery', 'pickup'] },
      RESTAURANT_AUDIT_FIELDS,
    );
    expect(changes.map((change) => [change.from, change.to])).toEqual([
      ['Pix', 'Pix, Dinheiro, novoMetodo'],
      ['Entrega', 'Entrega, Retirada'],
    ]);
  });
});
