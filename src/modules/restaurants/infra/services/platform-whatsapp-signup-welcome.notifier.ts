import { IPlatformWhatsAppConnectionService } from '../../../whatsapp-connection/domain/services/i-platform-whatsapp-connection.service';
import { ISignupWelcomeNotifier } from '../../domain/services/i-signup-welcome-notifier';
import { buildSignupWelcomeMessage } from '../../domain/signup-welcome-message';
import { environment } from '../../../../shared/config/environment';

/**
 * specs/0312 REQ-5 — boas-vindas pelo WhatsApp da plataforma (o mesmo da prospecção, `specs/0124`). Sem número
 * informado ou com a sessão da plataforma desconectada, só registra no log e não envia; erro de envio também só
 * vai para o log.
 */
export class PlatformWhatsAppSignupWelcomeNotifier implements ISignupWelcomeNotifier {
  constructor(private readonly platformWhatsApp: IPlatformWhatsAppConnectionService) {}

  async notify(input: { phone: string; ownerName: string; restaurantName: string; slug: string }): Promise<void> {
    const phone = input.phone.replace(/\D/g, '');
    if (!phone) return;
    try {
      if (!(await this.platformWhatsApp.getConnectionStatus())) {
        console.warn('[signup-welcome] WhatsApp da plataforma desconectado — boas-vindas não enviadas');
        return;
      }
      await this.platformWhatsApp.sendMessage(phone, buildSignupWelcomeMessage({ ...input, publicAppBaseUrl: environment.publicApp.baseUrl }));
    } catch (error) {
      console.error('[signup-welcome] falha ao enviar as boas-vindas:', error);
    }
  }
}
