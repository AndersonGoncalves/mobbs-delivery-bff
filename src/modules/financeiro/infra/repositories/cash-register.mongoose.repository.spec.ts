import { CashRegisterMongooseRepository } from './cash-register.mongoose.repository';
import { CashRegisterSessionModel } from '../models/cash-register-session.mongoose.model';
import { CashMovementEntryModel } from '../models/cash-movement-entry.mongoose.model';

const lean = (value: unknown) => ({ lean: jest.fn().mockImplementation(async () => typeof value === 'function' ? value() : value) });
const session = () => ({
  _id: 's', restaurantId: 'r', businessDate: '2026-10-24', openedAt: new Date('2026-10-24T11:00:00Z'),
  status: 'aberto', openingBalance: 0, movementVersion: 0, movementWrites: 0,
});

describe('persistência concorrente do caixa (sem banco real)', () => {
  afterEach(() => jest.restoreAllMocks());

  // specs/0219-multiplas-sessoes-caixa-por-dia — `_id` deixou de ser determinístico
  // (`daily:<restaurantId>:<businessDate>`); a corrida agora é resolvida pelo índice único
  // parcial `{ restaurantId }`/`status: 'aberto'` do schema — simulado aqui via `restaurantId`.
  it('duas aberturas simultâneas do mesmo restaurante têm somente um vencedor, mesmo sem índice novo instalado', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(repository, 'findPendingSessions').mockResolvedValue([]);
    const openedForRestaurant = new Set<string>();
    jest.spyOn(CashRegisterSessionModel, 'create').mockImplementation((async (input: { restaurantId: string }) => {
      if (openedForRestaurant.has(input.restaurantId)) throw { code: 11000 };
      openedForRestaurant.add(input.restaurantId);
      return { toObject: () => input };
    }) as never);
    const results = await Promise.allSettled([
      repository.open('r', 0, 'one', false, new Date('2026-10-24T11:00:00Z')),
      repository.open('r', 100, 'two', false, new Date('2026-10-24T12:00:00Z')),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(openedForRestaurant.size).toBe(1);
  });

  // specs/0219-multiplas-sessoes-caixa-por-dia — decisão explícita do usuário (21/11/2026):
  // fechar o caixa não bloqueia mais abrir um novo na MESMA data (turnos/troca de operador);
  // revoga o teste antigo ("nunca reabre a data já fechada"), que checava exatamente o oposto.
  it('permite abrir uma nova sessão mesmo havendo uma sessão já FECHADA na mesma data', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(repository, 'findPendingSessions').mockResolvedValue([]);
    const create = jest.spyOn(CashRegisterSessionModel, 'create').mockImplementation((async (input) => ({
      toObject: () => input,
    })) as never);

    const opened = await repository.open('r', 0, 'one', false, new Date('2026-10-24T18:00:00Z'));

    expect(opened.status).toBe('aberto');
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ _id: expect.anything() }));
  });

  // specs/0219-multiplas-sessoes-caixa-por-dia — alimenta o seletor "Caixa para conferência"
  // (web) e o fallback de lançamento tardio (`CashRegisterService`); pode ter mais de uma sessão
  // fechada na mesma data agora (turnos/troca de operador).
  it('findClosedSessionsForDate retorna as sessões fechadas da data, mais antiga primeiro', async () => {
    const repository = new CashRegisterMongooseRepository();
    const find = jest.spyOn(CashRegisterSessionModel, 'find').mockReturnValue({
      sort: () => lean([
        { ...session(), _id: 'morning', status: 'fechado', closedAt: new Date('2026-10-24T15:00:00Z') },
        { ...session(), _id: 'afternoon', status: 'fechado', closedAt: new Date('2026-10-24T22:00:00Z') },
      ]),
    } as never);

    const closedSessions = await repository.findClosedSessionsForDate('r', '2026-10-24');

    expect(find).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: 'r', status: 'fechado' }));
    expect(closedSessions.map((item) => item.id)).toEqual(['morning', 'afternoon']);
  });

  // Ajuste explícito do usuário (02/11/2026) — nunca abrir uma data nova (manual ou automático)
  // enquanto uma data anterior segue aberta sem fechamento.
  it('ajuste 02/11/2026: recusa abrir uma data nova enquanto uma data anterior segue aberta', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(repository, 'findSessionByDate').mockResolvedValue(null);
    jest.spyOn(repository, 'findPendingSessions').mockResolvedValue([
      { id: 'old', restaurantId: 'r', openedAt: '2026-10-23T11:00:00Z', businessDate: '2026-10-23', openingBalance: 0, status: 'aberto' },
    ]);
    const create = jest.spyOn(CashRegisterSessionModel, 'create');

    await expect(repository.open('r', 0, 'one', false, new Date('2026-10-24T12:00:00Z')))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(create).not.toHaveBeenCalled();
  });

  it('ajuste 02/11/2026: reopen() volta um caixa fechado pra aberto e limpa os dados do fechamento', async () => {
    const repository = new CashRegisterMongooseRepository();
    const closed = { ...session(), status: 'fechado', closedAt: new Date('2026-10-24T22:00:00Z'), closingBalance: 50, closedBy: 'one', closedAutomatically: false };
    const findOneAndUpdate = jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(
      lean({ ...closed, status: 'aberto', closedAt: undefined, closingBalance: undefined, closedAutomatically: undefined, reopenedBy: 'dono-1', reopenedAt: new Date('2026-10-25T09:00:00Z') }) as never,
    );

    const reopened = await repository.reopen('s', 'dono-1', new Date('2026-10-25T09:00:00Z'));

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 's', status: 'fechado' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'aberto', reopenedBy: 'dono-1' }),
        // Pedido explícito do usuário (follow-up, achado real 06/11/2026) — `accountingEndAt`
        // precisa sair junto do `$unset`, senão o caixa reaberto continua com o teto antigo
        // (ver `cashRegisterPeriodEnd`/cabeçalho de `reopen()`).
        $unset: expect.objectContaining({ accountingEndAt: '' }),
      }),
      { new: true },
    );
    expect(reopened).toMatchObject({ status: 'aberto', reopenedBy: 'dono-1' });
    expect(reopened.closedAt).toBeUndefined();
    expect(reopened.closingBalance).toBeUndefined();
  });

  it('ajuste 02/11/2026: reopen() recusa um caixa que não está fechado', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean(null) as never);

    await expect(repository.reopen('s', 'dono-1')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('duas notificações concorrentes do mesmo pagamento persistem somente uma entrada', async () => {
    const repository = new CashRegisterMongooseRepository();
    const stored = new Map<string, unknown>();
    jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean(session()) as never);
    jest.spyOn(CashRegisterSessionModel, 'updateOne').mockResolvedValue({} as never);
    jest.spyOn(CashMovementEntryModel, 'create').mockImplementation((async (input: { _id: string }) => {
      if (stored.has(input._id)) throw { code: 11000 };
      const doc = { ...input, createdAt: new Date() };
      stored.set(input._id, doc);
      return { toObject: () => doc };
    }) as never);
    jest.spyOn(CashMovementEntryModel, 'findById').mockImplementation(((id: string) => lean(stored.get(id))) as never);
    const input = { type: 'entrada' as const, amount: 10, description: 'Pix', orderId: 'o', paymentId: 'p' };
    const results = await Promise.all([repository.addMovement('s', input), repository.addMovement('s', input)]);
    expect(results[0].id).toBe(results[1].id);
    expect(stored.size).toBe(1);
  });

  // specs/0213 T011 — achado na homologação (28/11/2026): o estorno tinha o mesmo `_id` da venda e era
  // descartado em silêncio; o "troco a devolver" de mesa também.
  describe('specs/0213 T011 — estorno não colide com a venda do mesmo pedido', () => {
    function fakeStore() {
      const stored = new Map<string, Record<string, unknown>>();
      let seq = 0;
      jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean(session()) as never);
      jest.spyOn(CashRegisterSessionModel, 'updateOne').mockResolvedValue({} as never);
      jest.spyOn(CashMovementEntryModel, 'create').mockImplementation((async (input: { _id?: string }) => {
        const id = input._id ?? `auto-${(seq += 1)}`;
        if (stored.has(id)) throw { code: 11000 };
        const doc = { ...input, _id: id, createdAt: new Date() };
        stored.set(id, doc);
        return { toObject: () => doc };
      }) as never);
      jest.spyOn(CashMovementEntryModel, 'findById').mockImplementation(((id: string) => lean(stored.get(id))) as never);
      return stored;
    }

    it('venda + estorno do mesmo pedido na mesma sessão gravam os dois', async () => {
      const stored = fakeStore();
      const repository = new CashRegisterMongooseRepository();

      await repository.addMovement('s', { type: 'entrada', amount: 3, description: 'Venda #14 (Pix)', orderId: 'o-14', paymentMethod: 'pix' });
      await repository.addMovement('s', { type: 'saida', amount: 3, description: 'Estorno - Venda #14 (Pix)', orderId: 'o-14', paymentMethod: 'pix' });

      expect([...stored.values()].map((doc) => doc.type)).toEqual(['entrada', 'saida']);
    });

    it('o estorno do pedido continua sendo gravado uma vez só (dois cancelamentos simultâneos)', async () => {
      const stored = fakeStore();
      const repository = new CashRegisterMongooseRepository();
      const reversal = { type: 'saida' as const, amount: 3, description: 'Estorno - Venda #14 (Pix)', orderId: 'o-14', paymentMethod: 'pix' };

      await Promise.all([repository.addMovement('s', reversal), repository.addMovement('s', reversal)]);

      expect(stored.size).toBe(1);
    });

    it('troco a devolver de mesa (saída com paymentId) grava junto da entrada do mesmo pagamento, e pode repetir', async () => {
      const stored = fakeStore();
      const repository = new CashRegisterMongooseRepository();

      await repository.addMovement('s', { type: 'entrada', amount: 50, description: 'Mesa/balcão #8 (Dinheiro)', orderId: 'o-8', paymentId: 'pay-1', paymentMethod: 'cash' });
      await repository.addMovement('s', { type: 'saida', amount: 5, description: 'Troco a devolver - Mesa/balcão #8 (Dinheiro)', orderId: 'o-8', paymentId: 'pay-1', paymentMethod: 'cash' });
      await repository.addMovement('s', { type: 'saida', amount: 2, description: 'Troco a devolver - Mesa/balcão #8 (Dinheiro)', orderId: 'o-8', paymentId: 'pay-1', paymentMethod: 'cash' });

      expect([...stored.values()].map((doc) => [doc.type, doc.amount])).toEqual([['entrada', 50], ['saida', 5], ['saida', 2]]);
    });
  });

  it('duas conferências simultâneas não sobrescrevem o primeiro fechamento', async () => {
    const repository = new CashRegisterMongooseRepository();
    const state = session();
    jest.spyOn(CashRegisterSessionModel, 'findById').mockImplementation(() => lean({ ...state }) as never);
    jest.spyOn(repository, 'getCalculatedBalance').mockResolvedValue(10);
    jest.spyOn(repository, 'getExpectedCash').mockResolvedValue(10);
    jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockImplementation(((_filter: unknown, update: { $set: object }) => lean(() => {
      if (state.status !== 'aberto') return null;
      Object.assign(state, update.$set);
      return { ...state };
    })) as never);
    const results = await Promise.allSettled([repository.close('s', 10, 'one'), repository.close('s', 20, 'two')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(state).toMatchObject({ closingBalance: 10, closedBy: 'one', closedAutomatically: false });
  });

  it('recusa fechamento enquanto uma gravação de movimento está em andamento', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findById').mockReturnValue(lean({ ...session(), movementWrites: 1 }) as never);
    const close = jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate');
    await expect(repository.close('s', 10)).rejects.toMatchObject({ statusCode: 409 });
    expect(close).not.toHaveBeenCalled();
  });

  it('recusa um saldo conferido que mudou durante o fechamento', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findById').mockReturnValue(lean(session()) as never);
    jest.spyOn(repository, 'getCalculatedBalance').mockResolvedValue(10);
    jest.spyOn(repository, 'getExpectedCash').mockResolvedValue(10);
    const update = jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean(null) as never);
    await expect(repository.close('s', 10)).rejects.toMatchObject({ statusCode: 409 });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ movementVersion: 0, movementWrites: 0, status: 'aberto' }), expect.anything(), { new: true });
  });

  // Pedido explícito do usuário (follow-up, achado real 06/11/2026) — venda automática lançada
  // num caixa já fechado (`addAutomaticEntry`, caso 2 do cabeçalho em `cash-register.service.ts`)
  // não pode mudar o "Saldo calculado" de uma conferência que já aconteceu; `getCalculatedBalance`
  // soma só os lançamentos até `closedAt`.
  it('getCalculatedBalance de sessão fechada ignora lançamento com createdAt depois do fechamento', async () => {
    const repository = new CashRegisterMongooseRepository();
    const closedAt = new Date('2026-10-24T12:00:00Z');
    jest.spyOn(CashRegisterSessionModel, 'findById').mockReturnValue(lean({ ...session(), status: 'fechado', closedAt, openingBalance: 0 }) as never);
    const find = jest.spyOn(CashMovementEntryModel, 'find').mockReturnValue({
      sort: () => lean([
        { _id: 'mv-antes', cashRegisterSessionId: 's', type: 'entrada', amount: 50, description: 'Venda #1', createdAt: new Date('2026-10-24T11:00:00Z') },
        { _id: 'mv-depois', cashRegisterSessionId: 's', type: 'entrada', amount: 7, description: 'Venda #8', createdAt: new Date('2026-10-24T12:00:01Z') },
      ]),
    } as never);

    const balance = await repository.getCalculatedBalance('s');

    expect(find).toHaveBeenCalledWith({ cashRegisterSessionId: 's' });
    expect(balance).toBe(50);
  });

  // Achado real (10/11/2026) — venda automática (`orderId` presente) chegando numa sessão já
  // FECHADA (caso 2 de `addAutomaticEntry`) sempre lançava `ConflictError` aqui, descartado em
  // silêncio pelo `try/catch` do `OrdersController` — o lançamento nunca era criado de verdade.
  it('addMovement grava uma venda automática tardia mesmo com a sessão já fechada', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean(null) as never);
    jest.spyOn(CashRegisterSessionModel, 'findOne').mockReturnValue(lean({ ...session(), status: 'fechado' }) as never);
    jest.spyOn(CashMovementEntryModel, 'create').mockImplementation((async (input: { _id?: string }) => ({
      toObject: () => ({ ...input, createdAt: new Date() }),
    })) as never);

    const movement = await repository.addMovement('s', {
      type: 'entrada', amount: 42, description: 'Venda #147 (Dinheiro)', orderId: 'o-147', paymentMethod: 'cash',
    });

    expect(movement).toMatchObject({ orderId: 'o-147', amount: 42 });
  });

  it('addMovement continua recusando lançamento MANUAL (sem orderId) numa sessão fechada', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean(null) as never);
    const findOne = jest.spyOn(CashRegisterSessionModel, 'findOne');
    const create = jest.spyOn(CashMovementEntryModel, 'create');

    await expect(repository.addMovement('s', { type: 'saida', amount: 20, description: 'Sangria' }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(findOne).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('addMovement recusa venda automática tardia quando a sessão nem está fechada (foi removida/outro id)', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean(null) as never);
    jest.spyOn(CashRegisterSessionModel, 'findOne').mockReturnValue(lean(null) as never);

    await expect(repository.addMovement('s', { type: 'entrada', amount: 42, description: 'Venda #147', orderId: 'o-147' }))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it('getCalculatedBalance de sessão aberta soma tudo, sem nenhum teto', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findById').mockReturnValue(lean({ ...session(), status: 'aberto', openingBalance: 0 }) as never);
    jest.spyOn(CashMovementEntryModel, 'find').mockReturnValue({
      sort: () => lean([
        { _id: 'mv-1', cashRegisterSessionId: 's', type: 'entrada', amount: 50, description: 'Venda #1', createdAt: new Date('2026-10-24T11:00:00Z') },
        { _id: 'mv-2', cashRegisterSessionId: 's', type: 'entrada', amount: 7, description: 'Venda #8', createdAt: new Date('2026-10-25T03:00:00Z') },
      ]),
    } as never);

    const balance = await repository.getCalculatedBalance('s');

    expect(balance).toBe(57);
  });

  // QA B08 — caso real: R$ 6 em dinheiro + R$ 6 em Pix, R$ 6 contados na gaveta.
  it('fechamento compara o contado só com o dinheiro esperado e grava esse valor', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findById').mockReturnValue(lean({ ...session(), openingBalance: 0 }) as never);
    jest.spyOn(CashMovementEntryModel, 'find').mockReturnValue({
      sort: () => lean([
        { _id: 'mv-1', cashRegisterSessionId: 's', type: 'entrada', amount: 6, description: 'Mesa/balcão #35', orderId: 'o-35', paymentMethod: 'cash', createdAt: new Date() },
        { _id: 'mv-2', cashRegisterSessionId: 's', type: 'entrada', amount: 6, description: 'Mesa/balcão #36', orderId: 'o-36', paymentMethod: 'pix', createdAt: new Date() },
      ]),
    } as never);
    const update = jest.spyOn(CashRegisterSessionModel, 'findOneAndUpdate').mockReturnValue(lean({ ...session(), status: 'fechado', closingBalance: 6, expectedCash: 6 }) as never);

    const result = await repository.close('s', 6);

    expect(result).toMatchObject({ calculatedBalance: 12, expectedCash: 6, difference: 0 });
    expect(update).toHaveBeenCalledWith(expect.anything(), { $set: expect.objectContaining({ closingBalance: 6, expectedCash: 6 }) }, { new: true });
  });

  it('getExpectedCash soma abertura e dinheiro, desconta sangria e ignora Pix e cartões', async () => {
    const repository = new CashRegisterMongooseRepository();
    jest.spyOn(CashRegisterSessionModel, 'findById').mockReturnValue(lean({ ...session(), openingBalance: 100 }) as never);
    jest.spyOn(CashMovementEntryModel, 'find').mockReturnValue({
      sort: () => lean([
        { _id: '1', type: 'entrada', amount: 50, paymentMethod: 'cash', createdAt: new Date() },
        { _id: '2', type: 'saida', amount: 30.1, createdAt: new Date() },
        { _id: '3', type: 'entrada', amount: 20, paymentMethod: 'pix', createdAt: new Date() },
        { _id: '4', type: 'entrada', amount: 20, paymentMethod: 'debitCard', createdAt: new Date() },
        { _id: '5', type: 'saida', amount: 5, paymentMethod: 'pix', createdAt: new Date() },
      ]),
    } as never);

    expect(await repository.getExpectedCash('s')).toBe(119.9);
  });
});
