/** specs/0309 REQ-8 — parâmetro da plataforma (documento único): percentual da modalidade "suporte pelo revendedor",
 * em pontos-base (4000 = 40%). Alterar só vale para vínculos ligados depois — o vínculo congela o seu `rateBps`. */
export interface ResellerProgramSettings {
  supportRateBps: number;
}

export const DEFAULT_RESELLER_PROGRAM_SETTINGS: Readonly<ResellerProgramSettings> = { supportRateBps: 4000 };

export interface IResellerProgramSettingsRepository {
  get(): Promise<ResellerProgramSettings>;
  update(settings: ResellerProgramSettings): Promise<ResellerProgramSettings>;
}
