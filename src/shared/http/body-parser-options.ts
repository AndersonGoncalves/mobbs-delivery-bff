/**
 * specs/0361 REQ-11 — teto do corpo da requisição: 1 MB. Nenhuma rota recebe arquivo no corpo
 * (imagens vão direto ao S3 por URL assinada, módulo `uploads`); sem teto, qualquer um podia mandar
 * corpos enormes e esgotar a memória do container (300 MB). Acima disso o Restify responde 413.
 */
export const MAX_BODY_SIZE_BYTES = 1024 * 1024;

export const BODY_PARSER_OPTIONS = { maxBodySize: MAX_BODY_SIZE_BYTES } as const;
