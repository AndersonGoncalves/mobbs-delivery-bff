import type { Request, Response, Server } from 'restify';
import { NotFoundError } from 'restify-errors';
import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { parseBody } from '../../../shared/http/validate';
import type { HelpArticle, IHelpArticleRepository } from '../domain/help-article';
import { helpArticleSlugSchema, listHelpArticlesSchema } from './help-article.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0105-modulo-ajuda-retaguarda REQ-8/REQ-9 — manual de ajuda da retaguarda. Só exige
 * operador autenticado (`firebaseAuthMiddleware` + `restaurantOperatorMiddleware`), sem checagem
 * de papel: o manual fica aberto a todos os papéis, igual às outras páginas do grupo "Ajuda"
 * (REQ-9) — ver qualquer operador de qualquer restaurante, não é um recurso restrito por loja.
 */
export class HelpArticleController extends BaseRouter {
  constructor(
    private readonly repository: IHelpArticleRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware];

    application.get('/help/articles', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const { audience } = parseBody(listHelpArticlesSchema, req.query);
      res.json(200, await this.repository.list(audience));
    });

    // specs/0244 REQ-12 — Central de Ajuda pública (`/ajuda` e `/ajuda/<slug>` na web), sem login:
    // só leitura, só artigos da retaguarda que já têm slug — é o link que o suporte manda ao cliente.
    application.get('/public/help/articles', async (_req: Request, res: Response) => {
      const articles = await this.repository.list('retaguarda');
      res.json(200, articles.filter((article) => article.slug).map(toPublicArticle));
    });

    application.get('/public/help/articles/:slug', async (req: Request, res: Response) => {
      const parsed = helpArticleSlugSchema.safeParse(req.params);
      const article = parsed.success ? await this.repository.findBySlug('retaguarda', parsed.data.slug) : null;
      if (!article) throw new NotFoundError('Artigo não encontrado');
      res.json(200, toPublicArticle(article));
    });
  }
}

/** Só o que a página pública mostra — sem id interno nem datas. */
function toPublicArticle(article: HelpArticle) {
  const { moduleKey, moduleLabel, moduleOrder, itemLabel, itemOrder, linkTo, title, slug, videos, steps } = article;
  return { moduleKey, moduleLabel, moduleOrder, itemLabel, itemOrder, linkTo, title, slug, videos, steps };
}
