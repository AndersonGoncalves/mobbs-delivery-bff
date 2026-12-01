import { isIFoodPlatformAppConfigured, resolveIFoodCredentials } from './ifood-credentials';

describe('resolveIFoodCredentials (specs/0236 REQ-1/REQ-4)', () => {
  const platform = { clientId: 'platform-id', clientSecret: 'platform-secret' };

  it('AC-1: restaurante só com Merchant ID usa o app da plataforma', () => {
    expect(resolveIFoodCredentials({ ifoodMerchantId: 'm-1' }, platform)).toEqual({ clientId: 'platform-id', clientSecret: 'platform-secret' });
  });

  it('AC-2: credenciais próprias do restaurante têm precedência', () => {
    expect(
      resolveIFoodCredentials({ ifoodMerchantId: 'm-1', ifoodClientId: 'own-id', ifoodClientSecret: 'own-secret' }, platform),
    ).toEqual({ clientId: 'own-id', clientSecret: 'own-secret' });
  });

  it('sem Merchant ID (não vinculado) → null, mesmo com a plataforma configurada', () => {
    expect(resolveIFoodCredentials({ ifoodClientId: 'own-id', ifoodClientSecret: 'own-secret' }, platform)).toBeNull();
    expect(resolveIFoodCredentials(null, platform)).toBeNull();
  });

  it('sem credenciais próprias e sem app da plataforma → null', () => {
    expect(resolveIFoodCredentials({ ifoodMerchantId: 'm-1' }, {})).toBeNull();
    expect(resolveIFoodCredentials({ ifoodMerchantId: 'm-1', ifoodClientId: 'own-id' }, { clientId: 'x' })).toBeNull();
  });

  it('isIFoodPlatformAppConfigured exige os dois valores', () => {
    expect(isIFoodPlatformAppConfigured(platform)).toBe(true);
    expect(isIFoodPlatformAppConfigured({ clientId: 'x' })).toBe(false);
    expect(isIFoodPlatformAppConfigured({})).toBe(false);
  });
});
