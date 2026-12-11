import { IPlatformWhatsAppConnectionService } from '../../../whatsapp-connection/domain/services/i-platform-whatsapp-connection.service';
import { IProspect } from '../../domain/entities/prospect.entity';
import { IProspectRepository } from '../../domain/repositories/prospect.repository.interface';
import { ProspectBatchRefusedError } from '../../domain/services/i-prospect-outreach.service';
import { ProspectOutreachOptions, ProspectOutreachService } from './prospect-outreach.service';

function buildProspect(overrides: Partial<IProspect> = {}): IProspect {
  return {
    id: 'p-1',
    placeId: 'place-1',
    establishmentName: 'Pizzaria do João',
    category: 'pizzaria',
    phone: '85986404604',
    latitude: -3.73,
    longitude: -38.52,
    createdAt: '2026-10-08T12:00:00.000Z',
    ...overrides,
  };
}

describe('ProspectOutreachService (specs/0124-campanha-whatsapp-prospects)', () => {
  function setup(options?: { prospects?: Record<string, IProspect | null>; timing?: Partial<ProspectOutreachOptions> }) {
    const prospects = options?.prospects ?? { 'p-1': buildProspect(), 'p-2': buildProspect({ id: 'p-2', phone: '85988887777' }) };

    const prospectRepository: Partial<IProspectRepository> = {
      findById: jest.fn().mockImplementation((id: string) => Promise.resolve(prospects[id] ?? null)),
      markContacted: jest.fn().mockResolvedValue(undefined),
      markContactFailed: jest.fn().mockResolvedValue(undefined),
    };
    const platformWhatsAppConnectionService: Partial<IPlatformWhatsAppConnectionService> = {
      getConnectionStatus: jest.fn().mockResolvedValue(true),
      sendMessage: jest.fn().mockResolvedValue(undefined),
      sendImageMessage: jest.fn().mockResolvedValue(undefined),
    };

    const service = new ProspectOutreachService(
      prospectRepository as IProspectRepository,
      platformWhatsAppConnectionService as IPlatformWhatsAppConnectionService,
      { minIntervalMs: 0, maxIntervalMs: 0, reconnectGraceMs: 0, ...options?.timing }, // sem espera real nos testes
    );

    const until = async (check: () => boolean) => {
      const limit = Date.now() + 2000;
      while (!check() && Date.now() < limit) await new Promise((resolve) => setTimeout(resolve, 2));
      expect(check()).toBe(true);
    };
    const run = async (ids: string[], message: string, imageUrl?: string) => {
      await service.startBatch(ids, message, imageUrl);
      await until(() => service.getBatch()?.status !== 'running');
      return service.getBatch()!;
    };

    return { run, until, service, prospectRepository, platformWhatsAppConnectionService };
  }

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  // AC-4/REQ-6/REQ-7 — envia e grava lastContactedAt.
  it('envia pros prospects selecionados e grava lastContactedAt em cada um', async () => {
    const { run, prospectRepository, platformWhatsAppConnectionService } = setup();

    const batch = await run(['p-1', 'p-2'], 'Olá {nomeContato}!');

    expect(platformWhatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(2);
    expect(platformWhatsAppConnectionService.sendMessage).toHaveBeenCalledWith('85986404604', 'Olá Pizzaria do João!');
    expect(prospectRepository.markContacted).toHaveBeenCalledWith('p-1', expect.any(String));
    expect(prospectRepository.markContacted).toHaveBeenCalledWith('p-2', expect.any(String));
    expect(batch).toMatchObject({ status: 'completed', total: 2, sent: 2, failures: [] });
  });

  // REQ-3.1 — usa contactName quando preenchido, senão establishmentName.
  it('usa contactName no lugar do nome do estabelecimento quando preenchido', async () => {
    const { run, platformWhatsAppConnectionService } = setup({
      prospects: { 'p-1': buildProspect({ contactName: 'Seu João' }) },
    });

    await run(['p-1'], 'Oi {nomeContato}');

    expect(platformWhatsAppConnectionService.sendMessage).toHaveBeenCalledWith('85986404604', 'Oi Seu João');
  });

  // REQ-6 — imagem opcional usa sendImageMessage.
  it('com imagem, usa sendImageMessage em vez de sendMessage', async () => {
    const { run, platformWhatsAppConnectionService } = setup();

    await run(['p-1'], 'Olá!', 'https://s3.example.com/outreach.jpg');

    expect(platformWhatsAppConnectionService.sendImageMessage).toHaveBeenCalledWith('85986404604', 'https://s3.example.com/outreach.jpg', 'Olá!');
    expect(platformWhatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
  });

  // AC-5/REQ-8 — falha num prospect não impede os demais.
  it('falha num prospect não interrompe o envio dos demais', async () => {
    const { run, platformWhatsAppConnectionService, prospectRepository } = setup();
    (platformWhatsAppConnectionService.sendMessage as jest.Mock)
      .mockRejectedValueOnce(new Error('número inválido'))
      .mockResolvedValueOnce(undefined);

    const batch = await run(['p-1', 'p-2'], 'Olá!');

    expect(platformWhatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(2);
    expect(batch).toMatchObject({
      status: 'completed',
      sent: 1,
      failures: [{ prospectId: 'p-1', establishmentName: 'Pizzaria do João', phone: '85986404604', error: 'número inválido' }],
    });
    expect(prospectRepository.markContacted).toHaveBeenCalledTimes(1);
    expect(prospectRepository.markContacted).toHaveBeenCalledWith('p-2', expect.any(String));
  });

  // REQ-5 — defesa no backend contra prospect sem telefone.
  it('prospect sem telefone falha sem tentar enviar', async () => {
    const { run, platformWhatsAppConnectionService } = setup({
      prospects: { 'p-1': buildProspect({ phone: undefined }) },
    });

    const batch = await run(['p-1'], 'Olá!');

    expect(platformWhatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    expect(batch.failures).toEqual([expect.objectContaining({ prospectId: 'p-1', error: 'Prospect sem telefone válido' })]);
  });

  it('prospect inexistente falha sem tentar enviar', async () => {
    const { run, platformWhatsAppConnectionService } = setup({ prospects: { 'p-1': null } });

    const batch = await run(['p-1'], 'Olá!');

    expect(platformWhatsAppConnectionService.sendMessage).not.toHaveBeenCalled();
    expect(batch.failures).toEqual([expect.objectContaining({ prospectId: 'p-1', error: 'Prospect não encontrado' })]);
  });

  // AC-6/REQ-9 — reenvio sempre permitido, sem checar lastContactedAt nenhum.
  it('reenviar pra um prospect já contatado é permitido e atualiza lastContactedAt', async () => {
    const { run, prospectRepository } = setup({
      prospects: { 'p-1': buildProspect({ lastContactedAt: '2026-10-01T10:00:00.000Z' }) },
    });

    const batch = await run(['p-1'], 'Olá de novo!');

    expect(batch.sent).toBe(1);
    expect(prospectRepository.markContacted).toHaveBeenCalledWith('p-1', expect.any(String));
  });

  describe('specs/0278-prospeccao-filtro-erros', () => {
    it('AC-1: a falha fica gravada no prospect, com o motivo', async () => {
      const { run, prospectRepository, platformWhatsAppConnectionService } = setup();
      (platformWhatsAppConnectionService.sendMessage as jest.Mock)
        .mockRejectedValueOnce(new Error('O WhatsApp não respondeu; a mensagem pode ter sido enviada. Confira antes de reenviar.'))
        .mockResolvedValueOnce(undefined);

      await run(['p-1', 'p-2'], 'Olá');

      expect(prospectRepository.markContactFailed).toHaveBeenCalledTimes(1);
      expect(prospectRepository.markContactFailed).toHaveBeenCalledWith(
        'p-1', expect.any(String), 'O WhatsApp não respondeu; a mensagem pode ter sido enviada. Confira antes de reenviar.', false,
      );
      expect(prospectRepository.markContacted).toHaveBeenCalledWith('p-2', expect.any(String));
    });

    it('AC-4: "não está registrado no WhatsApp" marca o prospect como sem WhatsApp', async () => {
      const { run, prospectRepository, platformWhatsAppConnectionService } = setup();
      (platformWhatsAppConnectionService.sendMessage as jest.Mock)
        .mockRejectedValueOnce(new Error('O número 5588981951554 não está registrado no WhatsApp'));

      await run(['p-1'], 'Olá');

      expect(prospectRepository.markContactFailed).toHaveBeenCalledWith(
        'p-1', expect.any(String), 'O número 5588981951554 não está registrado no WhatsApp', true,
      );
    });

    it('falha ao gravar o erro não interrompe o lote', async () => {
      const { run, prospectRepository, platformWhatsAppConnectionService } = setup();
      (platformWhatsAppConnectionService.sendMessage as jest.Mock).mockRejectedValueOnce(new Error('falhou'));
      (prospectRepository.markContactFailed as jest.Mock).mockRejectedValueOnce(new Error('banco fora'));

      const batch = await run(['p-1', 'p-2'], 'Olá');

      expect(batch.sent).toBe(1);
      expect(batch.failures).toHaveLength(1);
    });
  });

  describe('lote em segundo plano (specs/0247)', () => {
    const sevenProspects = Object.fromEntries(
      Array.from({ length: 7 }, (_, index) => [`p-${index}`, buildProspect({ id: `p-${index}` })]),
    );

    it('AC-4: responde na hora, com o lote em andamento', async () => {
      const { service, until, platformWhatsAppConnectionService } = setup();
      let release: () => void = () => undefined;
      (platformWhatsAppConnectionService.sendMessage as jest.Mock).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );

      const batch = await service.startBatch(['p-1', 'p-2'], 'Olá!');

      expect(batch).toMatchObject({ status: 'running', total: 2, sent: 0 });
      await until(() => (platformWhatsAppConnectionService.sendMessage as jest.Mock).mock.calls.length === 1);
      release();
      await until(() => service.getBatch()?.status === 'completed');
    });

    it('AC-5: recusa um segundo lote enquanto o primeiro roda, e não repete contato no mesmo lote', async () => {
      const { service, until, platformWhatsAppConnectionService } = setup({ timing: { minIntervalMs: 60_000, maxIntervalMs: 60_000 } });

      const batch = await service.startBatch(['p-1', 'p-1', 'p-2'], 'Olá!');
      expect(batch.total).toBe(2);
      await expect(service.startBatch(['p-2'], 'Olá!')).rejects.toBeInstanceOf(ProspectBatchRefusedError);

      await until(() => service.getBatch()?.sent === 1);
      service.stopBatch();
      await until(() => service.getBatch()?.status === 'stopped');
      expect(platformWhatsAppConnectionService.sendMessage).toHaveBeenCalledTimes(1);
    });

    it('AC-6: o intervalo padrão fica entre 20 e 40 segundos', async () => {
      const { prospectRepository, platformWhatsAppConnectionService, until } = setup();
      const service = new ProspectOutreachService(
        prospectRepository as IProspectRepository,
        platformWhatsAppConnectionService as IPlatformWhatsAppConnectionService,
      );
      const timeoutSpy = jest.spyOn(global, 'setTimeout');
      jest.spyOn(Math, 'random').mockReturnValue(0.5);

      await service.startBatch(['p-1', 'p-2'], 'Olá!');
      await until(() => timeoutSpy.mock.calls.some(([, ms]) => ms === 30_000));
      service.stopBatch();
      await until(() => service.getBatch()?.status === 'stopped');
    });

    it('AC-7: recusa começar com o WhatsApp desconectado', async () => {
      const { service, platformWhatsAppConnectionService } = setup();
      (platformWhatsAppConnectionService.getConnectionStatus as jest.Mock).mockResolvedValue(false);

      await expect(service.startBatch(['p-1'], 'Olá!')).rejects.toBeInstanceOf(ProspectBatchRefusedError);
      expect(service.getBatch()).toBeNull();
    });

    it('AC-7: para se o WhatsApp desconectar e não voltar', async () => {
      const { run, platformWhatsAppConnectionService } = setup();
      (platformWhatsAppConnectionService.getConnectionStatus as jest.Mock)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(true)
        .mockResolvedValue(false);

      const batch = await run(['p-1', 'p-2'], 'Olá!');

      expect(batch).toMatchObject({ status: 'stopped', sent: 1, failures: [], stopReason: 'O WhatsApp da plataforma desconectou.' });
    });

    it('AC-7: uma queda que volta sozinha não para o lote', async () => {
      const { run, platformWhatsAppConnectionService } = setup({ timing: { reconnectGraceMs: 50 } });
      (platformWhatsAppConnectionService.getConnectionStatus as jest.Mock)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true);

      const batch = await run(['p-1', 'p-2'], 'Olá!');

      expect(batch).toMatchObject({ status: 'completed', sent: 2 });
    });

    it('AC-7: para depois de 5 falhas seguidas', async () => {
      const { run, platformWhatsAppConnectionService } = setup({ prospects: sevenProspects });
      (platformWhatsAppConnectionService.sendMessage as jest.Mock).mockRejectedValue(new Error('falhou'));

      const batch = await run(Object.keys(sevenProspects), 'Olá!');

      expect(batch).toMatchObject({ status: 'stopped', stopReason: '5 falhas seguidas.' });
      expect(batch.failures).toHaveLength(5);
    });

    it('envio sem resposta vira falha e não prende o lote', async () => {
      const { run, platformWhatsAppConnectionService } = setup({ timing: { sendTimeoutMs: 10 } });
      (platformWhatsAppConnectionService.sendMessage as jest.Mock).mockReturnValueOnce(new Promise(() => undefined));

      const batch = await run(['p-1', 'p-2'], 'Olá!');

      expect(batch).toMatchObject({ status: 'completed', sent: 1 });
      expect(batch.failures[0].error).toContain('pode ter sido enviada');
    });

    it('mensagem enviada cuja marcação falhou conta como enviada (não é reenviada)', async () => {
      const { run, prospectRepository } = setup();
      (prospectRepository.markContacted as jest.Mock).mockRejectedValue(new Error('banco fora'));

      const batch = await run(['p-1'], 'Olá!');

      expect(batch).toMatchObject({ status: 'completed', sent: 1, failures: [] });
    });
  });

  // AC-8/AC-9/REQ-11/REQ-11.1 — envio avulso, sem nenhum registro de prospect envolvido.
  describe('contactAdHoc', () => {
    it('REQ-11: envia só pro número informado, sem mexer em nenhum prospect', async () => {
      const { service, platformWhatsAppConnectionService, prospectRepository } = setup();

      await service.contactAdHoc('85999998888', 'Olá {nomeContato}!');

      // Achado (20/11/2026) — sem nome, a sentença inteira do placeholder é removida, não só o
      // placeholder em branco (ver build-prospect-outreach-message.ts).
      expect(platformWhatsAppConnectionService.sendMessage).toHaveBeenCalledWith('85999998888', '');
      expect(prospectRepository.findById).not.toHaveBeenCalled();
      expect(prospectRepository.markContacted).not.toHaveBeenCalled();
    });

    it('com imagem, usa sendImageMessage', async () => {
      const { service, platformWhatsAppConnectionService } = setup();

      await service.contactAdHoc('85999998888', 'Olá!', 'https://s3.example.com/outreach.jpg');

      expect(platformWhatsAppConnectionService.sendImageMessage).toHaveBeenCalledWith('85999998888', 'https://s3.example.com/outreach.jpg', 'Olá!');
    });

    // AC-9/REQ-11.1 — falha propaga (controller converte pra uma resposta clara).
    it('REQ-11.1: propaga a falha do envio pra quem chamou', async () => {
      const { service, platformWhatsAppConnectionService } = setup();
      (platformWhatsAppConnectionService.sendMessage as jest.Mock).mockRejectedValue(new Error('número inválido'));

      await expect(service.contactAdHoc('85999998888', 'Olá!')).rejects.toThrow('número inválido');
    });
  });
});
