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

  it('produto do catálogo sem foto, nome desconhecido ou ramo desconhecido: sem original', () => {
    expect(findDefaultCatalogImageUrl('comida_japonesa', 'Temaki Salmão')).toBeUndefined();
    expect(findDefaultCatalogImageUrl('pizzaria', 'Pizza da casa')).toBeUndefined();
    expect(findDefaultCatalogImageUrl(undefined, 'Pizza Mussarela')).toBeUndefined();
    expect(findDefaultCatalogImageUrl('loja_x', 'Pizza Mussarela')).toBeUndefined();
  });

  it('defaultImageUrl gravado tem prioridade sobre a dedução pelo nome', () => {
    expect(resolveOriginalImageUrl({ name: 'Pizza Mussarela', defaultImageUrl: 'https://img/gravada.jpeg' }, 'pizzaria')).toBe('https://img/gravada.jpeg');
    expect(resolveOriginalImageUrl({ name: 'Pizza Mussarela' }, 'pizzaria')).toContain('pizza-mussarela.jpeg');
  });
});
