import { ReferralModel } from './referral.mongoose.model';
import { ResellerClientModel } from '../../../resellers/infra/models/reseller-client.mongoose.model';
import { ResellerModel } from '../../../resellers/infra/models/reseller.mongoose.model';

describe('schemas da spec 0361 (sem banco)', () => {
  it('REQ-17: indicação nasce "aguardando" e aceita os três status', () => {
    const doc = new ReferralModel({ referrerCustomerId: 'cu-1', referredRestaurantId: 'r-1', rewardCents: 10000 });
    expect(doc.status).toBe('aguardando');
    for (const status of ['aguardando', 'pendente', 'pago']) {
      expect(new ReferralModel({ referrerCustomerId: 'cu-1', referredRestaurantId: 'r-1', rewardCents: 10000, status }).validateSync()).toBeUndefined();
    }
  });

  it('REQ-23: vínculo com origem "convite" é válido', () => {
    expect(new ResellerClientModel({ resellerId: 'x', restaurantId: 'r', origin: 'convite' }).validateSync()).toBeUndefined();
  });

  it('REQ-19: revendedor sem approvalStatus continua válido (= aprovado); pendente também', () => {
    const base = { name: 'Ana', email: 'a@x.com', phone: '1', code: 'ABC123' };
    expect(new ResellerModel(base).validateSync()).toBeUndefined();
    expect(new ResellerModel(base).get('approvalStatus')).toBeUndefined();
    expect(new ResellerModel({ ...base, approvalStatus: 'pendente' }).validateSync()).toBeUndefined();
  });
});
