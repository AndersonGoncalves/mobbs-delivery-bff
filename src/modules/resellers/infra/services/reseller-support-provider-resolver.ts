import type { IRestaurantSupportProviderResolver, RestaurantSupportProvider } from '../../../support/domain/restaurant-support-provider';
import type { IResellerRepository } from '../../domain/repositories/reseller.repository.interface';
import type { IResellerSupportAgreementRepository } from '../../domain/repositories/reseller-support-agreement.repository.interface';

/** specs/0309 REQ-18/REQ-20 — só devolve o revendedor com vínculo ativo E revendedor ativo com contato cadastrado
 * (defesa mesmo se o encerramento automático da inativação falhar); qualquer outra situação = plataforma. */
export class ResellerSupportProviderResolver implements IRestaurantSupportProviderResolver {
  constructor(
    private readonly supportAgreementRepository: IResellerSupportAgreementRepository,
    private readonly resellerRepository: IResellerRepository,
  ) {}

  async resolve(restaurantId: string): Promise<RestaurantSupportProvider> {
    const agreement = await this.supportAgreementRepository.findActiveByRestaurant(restaurantId);
    if (!agreement) return { provider: 'platform' };
    const reseller = await this.resellerRepository.findById(agreement.resellerId);
    if (!reseller?.isActive || !reseller.supportContact) return { provider: 'platform' };
    return {
      provider: 'reseller',
      agreementId: agreement.id,
      since: agreement.startedAt,
      reseller: {
        name: reseller.name,
        whatsapp: reseller.supportContact.whatsapp,
        email: reseller.supportContact.email,
        businessHours: reseller.supportContact.businessHours,
      },
    };
  }
}
