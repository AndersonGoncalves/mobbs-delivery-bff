/** specs/0395-prospeccao-sem-custo-google REQ-3/D5 — chamadas reais feitas à Google, por dia e por mês. */
export interface IPlacesUsageRepository {
  getUsage(period: { day: string; month: string }): Promise<{ dayUsed: number; monthUsed: number }>;
  add(period: { day: string; month: string }, calls: number): Promise<void>;
}
