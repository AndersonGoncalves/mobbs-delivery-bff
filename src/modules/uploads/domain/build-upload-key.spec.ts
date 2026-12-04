import { buildUploadKey, THUMBNAIL_KINDS, thumbnailKeyFor } from './build-upload-key';

describe('buildUploadKey', () => {
  it('logo: caminho fixo, sem UUID', () => {
    expect(buildUploadKey('logo', 'r-1', 'foto.png')).toBe('restaurants/r-1/logo.png');
  });

  it('defaultProductImage: caminho fixo, sem UUID', () => {
    expect(buildUploadKey('defaultProductImage', 'r-1', 'foto.jpg')).toBe('restaurants/r-1/default-product-image.jpg');
  });

  it('product: gera um UUID por chamada, dentro da pasta products/', () => {
    const key = buildUploadKey('product', 'r-1', 'foto.png');
    expect(key).toMatch(/^restaurants\/r-1\/products\/[0-9a-f-]{36}\.png$/);
  });

  it('banner: gera um UUID por chamada, dentro da pasta banners/', () => {
    const key = buildUploadKey('banner', 'r-1', 'foto.png');
    expect(key).toMatch(/^restaurants\/r-1\/banners\/[0-9a-f-]{36}\.png$/);
  });

  it('additionalGroupOption: gera um UUID por chamada, dentro da pasta additional-group-options/', () => {
    const key = buildUploadKey('additionalGroupOption', 'r-1', 'foto.png');
    expect(key).toMatch(/^restaurants\/r-1\/additional-group-options\/[0-9a-f-]{36}\.png$/);
  });

  // specs/0133-foto-materia-prima
  it('rawMaterial: gera um UUID por chamada, dentro da pasta raw-materials/', () => {
    const key = buildUploadKey('rawMaterial', 'r-1', 'foto.png');
    expect(key).toMatch(/^restaurants\/r-1\/raw-materials\/[0-9a-f-]{36}\.png$/);
  });

  it('operatorPhoto: gera um UUID por chamada, dentro da pasta operators/', () => {
    const key = buildUploadKey('operatorPhoto', 'r-1', 'foto.png');
    expect(key).toMatch(/^restaurants\/r-1\/operators\/[0-9a-f-]{36}\.png$/);
  });

  // Pedido explícito do usuário (follow-up) — automação de postagens no Instagram.
  it('instagramPost: gera um UUID por chamada, dentro da pasta instagram-posts/', () => {
    const key = buildUploadKey('instagramPost', 'r-1', 'foto.png');
    expect(key).toMatch(/^restaurants\/r-1\/instagram-posts\/[0-9a-f-]{36}\.png$/);
  });

  it('sem extensão no filename, usa "jpg" como fallback', () => {
    expect(buildUploadKey('logo', 'r-1', 'foto-sem-extensao')).toBe('restaurants/r-1/logo.jpg');
  });

  it('duas chamadas pro mesmo kind "product" geram UUIDs diferentes (sem colisão)', () => {
    const key1 = buildUploadKey('product', 'r-1', 'a.png');
    const key2 = buildUploadKey('product', 'r-1', 'a.png');
    expect(key1).not.toBe(key2);
  });
});

describe('thumbnailKeyFor (specs/0249 S04)', () => {
  it('coloca a miniatura em thumbs/ com o mesmo nome', () => {
    expect(thumbnailKeyFor('restaurants/r-1/products/abc.jpg')).toBe('restaurants/r-1/products/thumbs/abc.jpg');
    expect(thumbnailKeyFor('app-imagens/brigadeiro.jpeg')).toBe('app-imagens/thumbs/brigadeiro.jpeg');
  });

  it('só foto de produto ganha miniatura', () => {
    expect(THUMBNAIL_KINDS.has('product')).toBe(true);
    expect(THUMBNAIL_KINDS.has('logo')).toBe(false);
  });
});
