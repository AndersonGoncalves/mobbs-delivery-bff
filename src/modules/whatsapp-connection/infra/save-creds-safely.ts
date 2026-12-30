/**
 * specs/0013 T022 (30/12/2026) — o Baileys chama o `saveCreds` do evento `creds.update` sem tratar a Promise. Se o
 * Mongo falha bem nessa hora (queda rápida, ou desligamento do servidor), a rejeição ficava sem tratamento e o
 * `unhandledRejection` do `main.ts` reiniciava a API inteira, de todas as lojas. Aqui a falha vira uma linha de log;
 * a credencial continua em memória e a próxima gravação da sessão tenta de novo.
 */
export function saveCredsSafely(saveCreds: () => Promise<void>, sessionLabel: string): () => void {
  return () => {
    saveCreds().catch((error: unknown) => {
      // eslint-disable-next-line no-console
      console.error(
        `[whatsapp] falha ao gravar a credencial da sessão ${sessionLabel} (tenta de novo na próxima atualização):`,
        error instanceof Error ? error.message : error,
      );
    });
  };
}
