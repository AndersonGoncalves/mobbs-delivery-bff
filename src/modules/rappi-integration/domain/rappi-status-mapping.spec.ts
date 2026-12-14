import { isRappiCancelEvent, mapRappiWebhookEventToStatus, RAPPI_REJECT_TYPES } from './rappi-status-mapping';

describe('rappi-status-mapping (specs/0308-integracao-rappi REQ-7/REQ-9)', () => {
  it('AC-8: ORDER_EVENT_CANCEL vira "cancelado" com o motivo "Cancelado na Rappi"', () => {
    expect(mapRappiWebhookEventToStatus('ORDER_EVENT_CANCEL', 'cancel_by_user')).toEqual({ status: 'cancelado', reason: 'Cancelado na Rappi (cancel_by_user)' });
  });

  it('ORDER_OTHER_EVENT: entregue ao entregador → saiu para entrega; close_order → entregue; outros sem efeito', () => {
    expect(mapRappiWebhookEventToStatus('ORDER_OTHER_EVENT', 'hand_to_domiciliary')).toEqual({ status: 'saiuParaEntrega' });
    expect(mapRappiWebhookEventToStatus('ORDER_OTHER_EVENT', 'close_order')).toEqual({ status: 'entregue' });
    expect(mapRappiWebhookEventToStatus('ORDER_OTHER_EVENT', 'arrive')).toBeNull();
  });

  it('reconhece eventos de cancelamento do histórico e tem os 6 motivos de recusa', () => {
    expect(isRappiCancelEvent('canceled_with_charge')).toBe(true);
    expect(isRappiCancelEvent('cancel_by_support')).toBe(true);
    expect(isRappiCancelEvent('taken_visible_order')).toBe(false);
    expect(Object.keys(RAPPI_REJECT_TYPES)).toHaveLength(6);
  });
});
