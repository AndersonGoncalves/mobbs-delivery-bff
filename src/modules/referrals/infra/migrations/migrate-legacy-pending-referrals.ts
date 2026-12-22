import { ReferralModel } from '../models/referral.mongoose.model';

/**
 * specs/0361 REQ-17 — antes desta spec a indicação já nascia `pendente` (a pagar) no cadastro da loja, sem nenhum
 * pagamento. Toda `pendente` que nunca passou pela regra nova (sem `qualifiedAt`) volta a `aguardando`; o worker de
 * conferência (`ReferralQualificationService`) a devolve a `pendente` logo em seguida se a loja já cumprir a regra.
 * `pago` não muda. Roda a cada início do servidor (`main.ts`, junto das outras migrações): idempotente, porque a
 * indicação que volta a `pendente` pela regra nova ganha `qualifiedAt` e não é mais encontrada aqui.
 */
export async function migrateLegacyPendingReferrals(): Promise<number> {
  const result = await ReferralModel.updateMany(
    { referrerCustomerId: { $exists: true }, status: 'pendente', qualifiedAt: { $exists: false } },
    { $set: { status: 'aguardando' } },
  );
  return result.modifiedCount;
}
