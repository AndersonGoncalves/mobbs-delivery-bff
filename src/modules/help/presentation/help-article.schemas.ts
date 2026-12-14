import { z } from 'zod';
import { helpAudiences } from '../domain/help-article';

export const listHelpArticlesSchema = z.object({
  audience: z.enum(helpAudiences),
}).strict();

/** specs/0244 REQ-11/REQ-12 — slug do artigo público: minúsculas, números e hífen. */
export const helpArticleSlugSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
});
