import type { ResellerSupportAccess } from '../../../../shared/http/support-access';
import type { IResellerRepository } from '../../domain/repositories/reseller.repository.interface';
import type { IResellerSupportAgreementRepository } from '../../domain/repositories/reseller-support-agreement.repository.interface';

/** specs/0309 REQ-21 — implementação de `ResellerSupportAccess` (shared) com os repositórios de `resellers`. */
export class ResellerSupportAccessResolver implements ResellerSupportAccess {
  constructor(
    private readonly resellerRepository: IResellerRepository,
    private readonly supportAgreementRepository: IResellerSupportAgreementRepository,
  ) {}

  async resolve(email: string, restaurantId: string): Promise<{ resellerId: string; resellerName: string } | null> {
    const reseller = await this.resellerRepository.findByEmail(email);
    if (!reseller?.isActive) return null;
    const agreement = await this.supportAgreementRepository.findActiveByRestaurant(restaurantId);
    if (!agreement || agreement.resellerId !== reseller.id) return null;
    return { resellerId: reseller.id, resellerName: reseller.name };
  }

  async listRestaurantIds(email: string): Promise<string[]> {
    const reseller = await this.resellerRepository.findByEmail(email);
    if (!reseller?.isActive) return [];
    return (await this.supportAgreementRepository.listActiveByReseller(reseller.id)).map((agreement) => agreement.restaurantId);
  }
}
