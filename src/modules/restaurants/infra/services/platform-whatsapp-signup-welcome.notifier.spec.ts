import { IPlatformWhatsAppConnectionService } from '../../../whatsapp-connection/domain/services/i-platform-whatsapp-connection.service';
import { PlatformWhatsAppSignupWelcomeNotifier } from './platform-whatsapp-signup-welcome.notifier';

function buildPlatformWhatsApp(connected: boolean, sendMessage = jest.fn().mockResolvedValue(undefined)) {
  return { getConnectionStatus: jest.fn().mockResolvedValue(connected), sendMessage } as unknown as IPlatformWhatsAppConnectionService & {
    sendMessage: jest.Mock;
  };
}

const INPUT = { phone: '5511999999999', ownerName: 'João da Silva', restaurantName: 'Pizzaria do João', slug: 'pizzaria-do-joao' };

describe('PlatformWhatsAppSignupWelcomeNotifier (specs/0312 REQ-5)', () => {
  it('conectado: manda a mensagem de boas-vindas para o número do dono', async () => {
    const platformWhatsApp = buildPlatformWhatsApp(true);

    await new PlatformWhatsAppSignupWelcomeNotifier(platformWhatsApp).notify(INPUT);

    expect(platformWhatsApp.sendMessage).toHaveBeenCalledWith('5511999999999', expect.stringContaining('/pizzaria-do-joao'));
  });

  it('desconectado: não envia e não lança', async () => {
    const platformWhatsApp = buildPlatformWhatsApp(false);
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(new PlatformWhatsAppSignupWelcomeNotifier(platformWhatsApp).notify(INPUT)).resolves.toBeUndefined();

    expect(platformWhatsApp.sendMessage).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('erro no envio: só registra no log, não lança', async () => {
    const platformWhatsApp = buildPlatformWhatsApp(true, jest.fn().mockRejectedValue(new Error('sem rede')));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(new PlatformWhatsAppSignupWelcomeNotifier(platformWhatsApp).notify(INPUT)).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('sem número: não faz nada', async () => {
    const platformWhatsApp = buildPlatformWhatsApp(true);

    await new PlatformWhatsAppSignupWelcomeNotifier(platformWhatsApp).notify({ ...INPUT, phone: '' });

    expect(platformWhatsApp.getConnectionStatus).not.toHaveBeenCalled();
    expect(platformWhatsApp.sendMessage).not.toHaveBeenCalled();
  });
});
