/** specs/0247 REQ-9 — quem falhou no lote e por quê. */
export interface ProspectBatchFailure {
  prospectId: string;
  establishmentName: string;
  phone?: string;
  error: string;
}

export type ProspectBatchStatus = 'running' | 'completed' | 'stopped';

/** specs/0247 — retrato do lote em andamento (ou do último encerrado). Vive só em memória: um
 * reinício do servidor encerra o lote, e quem já recebeu segue marcado em `lastContactedAt`. */
export interface ProspectBatch {
  id: string;
  status: ProspectBatchStatus;
  total: number;
  sent: number;
  failures: ProspectBatchFailure[];
  /** Preenchido quando o lote parou antes do fim. */
  stopReason?: string;
  startedAt: string;
  finishedAt?: string;
}

/** specs/0247 REQ-5/REQ-7 — o lote não pôde começar (outro em andamento ou WhatsApp desconectado). */
export class ProspectBatchRefusedError extends Error {}

/**
 * specs/0124-campanha-whatsapp-prospects / specs/0247-prospeccao-filtros-e-envio-em-lote — orquestra
 * o envio da mensagem de abordagem comercial pela sessão de WhatsApp da plataforma.
 */
export interface IProspectOutreachService {
  /** REQ-4/REQ-5 (0247) — começa o lote em segundo plano e devolve na hora; lança
   * `ProspectBatchRefusedError` se não puder começar. */
  startBatch(prospectIds: string[], message: string, imageUrl?: string): Promise<ProspectBatch>;
  /** Lote em andamento ou o último encerrado; `null` se nenhum desde que o servidor subiu. */
  getBatch(): ProspectBatch | null;
  /** REQ-8 (0247) — pede a parada; a mensagem que já está saindo termina. */
  stopBatch(): ProspectBatch | null;
  /** specs/0124 REQ-11/REQ-11.1 — número avulso, fora da lista de prospects; nunca cria/atualiza
   * nenhum registro. */
  contactAdHoc(phone: string, message: string, imageUrl?: string): Promise<void>;
}
