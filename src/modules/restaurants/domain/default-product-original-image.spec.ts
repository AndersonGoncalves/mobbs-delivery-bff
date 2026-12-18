import { findDefaultCatalogImageUrl, normalizeProductName, resolveOriginalImageUrl } from './default-product-original-image';

// specs/0249 S40 — foto original de produto do cardápio padrão.
describe('default-product-original-image', () => {
  it('normaliza o nome: sem acento, sem caixa e sem espaços extras', () => {
    expect(normalizeProductName('  Guaraná   ANTARCTICA 1 litro ')).toBe('guarana antarctica 1 litro');
  });

  it('acha a foto pelo nome no cardápio do ramo da loja', () => {
    expect(findDefaultCatalogImageUrl('hamburgueria', 'x-bacon')).toContain('app-imagens/x-bacon.jpeg');
  });

  it('produto de outro ramo não casa (só o ramo da loja conta)', () => {
    expect(findDefaultCatalogImageUrl('hamburgueria', 'Pizza Mussarela')).toBeUndefined();
  });

  it('loja antiga de Açaí/Sorveteria ainda acha a foto dos lanches comuns que recebeu antes do S19', () => {
    expect(findDefaultCatalogImageUrl('acai_sorveteria', 'Coxinha de frango')).toContain('app-imagens/coxinha-frango.jpeg');
  });

  // specs/0332 AC-4 — o ramo antigo procura nos cardápios do Açaí e da Sorveteria.
  it('specs/0332 AC-4: loja antiga acai_sorveteria acha a foto do copo de açaí e do sundae', () => {
    expect(findDefaultCatalogImageUrl('acai_sorveteria', 'Açaí 500ml')).toContain('app-imagens/acai-500ml.webp');
    expect(findDefaultCatalogImageUrl('acai_sorveteria', 'Sundae')).toContain('app-imagens/sundae.webp');
    expect(findDefaultCatalogImageUrl('acai', 'Sundae')).toBeUndefined();
  });

  // specs/0325 REQ-8 — o Hot Roll (antigo exemplo de produto sem foto) ganhou foto; hoje todo produto do padrão tem.
  it('nome desconhecido ou ramo desconhecido: sem original', () => {
    expect(findDefaultCatalogImageUrl('comida_japonesa', 'Hot Roll')).toContain('app-imagens/hot-roll.webp');
    expect(findDefaultCatalogImageUrl('pizzaria', 'Pizza da casa')).toBeUndefined();
    expect(findDefaultCatalogImageUrl(undefined, 'Pizza Mussarela')).toBeUndefined();
    expect(findDefaultCatalogImageUrl('loja_x', 'Pizza Mussarela')).toBeUndefined();
  });

  it('defaultImageUrl gravado tem prioridade sobre a dedução pelo nome', () => {
    expect(resolveOriginalImageUrl({ name: 'Pizza Mussarela', defaultImageUrl: 'https://img/gravada.jpeg' }, 'pizzaria')).toBe('https://img/gravada.jpeg');
    expect(resolveOriginalImageUrl({ name: 'Pizza Mussarela' }, 'pizzaria')).toContain('pizza-mussarela.jpeg');
  });
});
