/**
 * specs/0349 REQ-1 — erro de resposta HTTP do iFood (API ou OAuth) com o status, para o worker
 * distinguir "sem permissão" (403) das outras falhas. A mensagem continua a mesma de antes.
 */
export class IFoodHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'IFoodHttpError';
  }
}
