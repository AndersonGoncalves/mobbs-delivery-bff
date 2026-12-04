import { IOrderFiscal } from './entities/order.entity';

/**
 * specs/0249 REQ-77 (QA S77) — `updateFiscal` substitui `Order.fiscal` inteiro (a reemissão grava `pendente` e depois o
 * resultado novo por cima). Esta função monta o objeto a gravar preservando o histórico de rejeições já salvo
 * (`previous`) e acrescentando a rejeição nova quando `next` é uma rejeição. O mesmo aviso repetido (webhook reenviado,
 * sem nova tentativa entre eles) não duplica: só entra quando o estado anterior não era já esta mesma rejeição.
 */
export function withFiscalRejectionHistory(previous: IOrderFiscal | undefined, next: IOrderFiscal, now: Date): IOrderFiscal {
  const rest: IOrderFiscal = { ...next };
  delete rest.rejections;
  const history = [...(previous?.rejections ?? [])];
  const isNewRejection =
    next.status === 'rejeitado' && !(previous?.status === 'rejeitado' && previous.rejectedReason === next.rejectedReason);
  if (isNewRejection) {
    history.push({ reason: next.rejectedReason || 'Documento rejeitado', at: now.toISOString() });
  }
  return history.length > 0 ? { ...rest, rejections: history } : rest;
}
