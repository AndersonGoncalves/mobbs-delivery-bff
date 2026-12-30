import { saveCredsSafely } from './save-creds-safely';

// specs/0013 T022 — falha do Mongo ao gravar a credencial vira log, não rejeição sem tratamento.
describe('saveCredsSafely (specs/0013 T022)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('falha ao gravar não gera rejeição sem tratamento e registra no log', async () => {
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const saveCreds = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED 172.18.0.2:27017'));

      saveCredsSafely(saveCreds, 'restaurante r-1')();
      await new Promise((resolve) => setImmediate(resolve));

      expect(saveCreds).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
      expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('restaurante r-1'), 'connect ECONNREFUSED 172.18.0.2:27017');
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('gravação que dá certo não registra erro', async () => {
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const saveCreds = jest.fn().mockResolvedValue(undefined);

    saveCredsSafely(saveCreds, 'da plataforma')();
    await new Promise((resolve) => setImmediate(resolve));

    expect(saveCreds).toHaveBeenCalledTimes(1);
    expect(errorLog).not.toHaveBeenCalled();
  });
});
