import { planThumbnails } from './thumbnail-candidates';

describe('planThumbnails (specs/0249 S04)', () => {
  it('inclui imagens gerais do app e fotos de produto dos restaurantes, sem miniatura ainda', () => {
    const plan = planThumbnails(['app-imagens/brigadeiro.jpeg', 'restaurants/r-1/products/abc.jpg', 'restaurants/r-2/products/x.PNG']);
    expect(plan.toCreate).toEqual([
      { key: 'app-imagens/brigadeiro.jpeg', thumbnailKey: 'app-imagens/thumbs/brigadeiro.jpeg' },
      { key: 'restaurants/r-1/products/abc.jpg', thumbnailKey: 'restaurants/r-1/products/thumbs/abc.jpg' },
      { key: 'restaurants/r-2/products/x.PNG', thumbnailKey: 'restaurants/r-2/products/thumbs/x.PNG' },
    ]);
  });

  it('pula a foto que já tem miniatura e nunca trata a própria miniatura como original', () => {
    const plan = planThumbnails(['restaurants/r-1/products/abc.jpg', 'restaurants/r-1/products/thumbs/abc.jpg', 'app-imagens/thumbs/y.jpg']);
    expect(plan.toCreate).toEqual([]);
    expect(plan.alreadyHaveThumbnail).toBe(1);
  });

  it('deixa de fora clientes finais, logo, banners, imagem padrão, subpastas e arquivos que não são imagem', () => {
    const plan = planThumbnails([
      'customers/c-1/photo.jpg',
      'restaurants/r-1/logo.png',
      'restaurants/r-1/banners/b.jpg',
      'restaurants/r-1/default-product-image.jpg',
      'restaurants/r-1/additional-group-options/o.jpg',
      'app-imagens/pasta/z.jpg',
      'app-imagens/leia-me.txt',
    ]);
    expect(plan.toCreate).toEqual([]);
    expect(plan.alreadyHaveThumbnail).toBe(0);
  });
});
