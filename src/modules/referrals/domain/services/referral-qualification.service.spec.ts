import { IReferral } from '../entities/referral.entity';
import { IReferralRepository } from '../repositories/referral.repository.interface';
import {
  evaluateReferralQualification,
  findReferrerCoincidences,
  ReferralQualificationService,
  ReferredRestaurantActivity,
} from './referral-qualification.service';

const SIGNUP = new Date('2026-11-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function activity(overrides: Partial<ReferredRestaurantActivity> = {}): ReferredRestaurantActivity {
  return { exists: true, active: true, firstPaidFeeAt: null, deliveredOrders: 0, distinctCustomers: 0, contact: { emails: [] }, ...overrides };
}

function referral(overrides: Partial<IReferral> = {}): IReferral {
  return { id: 'ref-1', referrerCustomerId: 'cu-1', referredRestaurantId: 'r-1', rewardCents: 10000, status: 'aguardando', createdAt: SIGNUP, ...overrides };
}

describe('evaluateReferralQualification (specs/0361 REQ-17, AC-14)', () => {
  it('1ª mensalidade paga libera na hora, mesmo no 1º dia e sem pedidos', () => {
    const result = evaluateReferralQualification(referral(), activity({ firstPaidFeeAt: new Date('2026-11-02') }), new Date(SIGNUP.getTime() + DAY));
    expect(result).toEqual({ qualifies: true, reason: 'mensalidade', daysSinceSignup: 1 });
  });

  it('30 dias + 10 pedidos entregues de outros clientes + loja ativa libera', () => {
    const result = evaluateReferralQualification(referral(), activity({ deliveredOrders: 10 }), new Date(SIGNUP.getTime() + 30 * DAY));
    expect(result).toEqual({ qualifies: true, reason: 'pedidos', daysSinceSignup: 30 });
  });

  it('29 dias com 10 pedidos continua aguardando', () => {
    expect(evaluateReferralQualification(referral(), activity({ deliveredOrders: 10 }), new Date(SIGNUP.getTime() + 29 * DAY + 23 * 3600 * 1000)).qualifies).toBe(false);
  });

  it('30 dias com 9 pedidos continua aguardando', () => {
    expect(evaluateReferralQualification(referral(), activity({ deliveredOrders: 9 }), new Date(SIGNUP.getTime() + 45 * DAY)).qualifies).toBe(false);
  });

  it('loja bloqueada não libera pela regra dos pedidos', () => {
    expect(evaluateReferralQualification(referral(), activity({ deliveredOrders: 50, active: false }), new Date(SIGNUP.getTime() + 60 * DAY)).qualifies).toBe(false);
  });

  it('loja apagada nunca libera', () => {
    expect(evaluateReferralQualification(referral(), activity({ exists: false, firstPaidFeeAt: new Date() }), new Date(SIGNUP.getTime() + 60 * DAY)).qualifies).toBe(false);
  });
});

describe('findReferrerCoincidences', () => {
  it('compara telefone só pelos dígitos, com ou sem 55, e e-mail sem diferença de maiúsculas', () => {
    expect(findReferrerCoincidences({ phone: '+55 (11) 98888-7777', email: 'Ana@X.com' }, { phone: '11988887777', emails: ['ana@x.com'] })).toEqual(['whatsapp', 'email']);
    expect(findReferrerCoincidences({ phone: '11988887777', email: 'ana@x.com' }, { phone: '11900000000', emails: ['outro@x.com'] })).toEqual([]);
    expect(findReferrerCoincidences({ phone: null, email: null }, { phone: undefined, emails: [] })).toEqual([]);
  });
});

describe('ReferralQualificationService.run', () => {
  it('passa a "a pagar" só quem cumpre a regra e segue mesmo se uma loja der erro', async () => {
    const repository = {
      listAwaiting: jest.fn().mockResolvedValue([referral({ id: 'a', referredRestaurantId: 'r-a' }), referral({ id: 'b', referredRestaurantId: 'r-b' }), referral({ id: 'c', referredRestaurantId: 'r-c' })]),
      markQualified: jest.fn().mockImplementation(async (id: string) => referral({ id, status: 'pendente' })),
    } as unknown as IReferralRepository;
    const source = {
      get: jest.fn().mockImplementation(async (restaurantId: string, referrerId: string) => {
        expect(referrerId).toBe('cu-1');
        if (restaurantId === 'r-a') return activity({ firstPaidFeeAt: new Date('2026-11-10') });
        if (restaurantId === 'r-b') throw new Error('falha');
        return activity({ deliveredOrders: 3 });
      }),
    };
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const now = new Date(SIGNUP.getTime() + 40 * DAY);
    const qualified = await new ReferralQualificationService(repository, source).run(now);

    expect(qualified).toEqual(['a']);
    expect(repository.markQualified).toHaveBeenCalledTimes(1);
    expect(repository.markQualified).toHaveBeenCalledWith('a', now, 'mensalidade');
    errorSpy.mockRestore();
  });
});
