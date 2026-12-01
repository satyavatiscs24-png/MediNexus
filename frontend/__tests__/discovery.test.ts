import { EXPLORE_ITEMS, HOME_DISCOVERY, filterDiscovery, getArticle } from '../constants/sampleContent';
import { splitColumns } from '../utils/masonry';

describe('discovery content', () => {
  it('has the Figma card counts', () => {
    expect(HOME_DISCOVERY).toHaveLength(4);
    expect(EXPLORE_ITEMS).toHaveLength(6);
  });
  it('For you shows everything', () => {
    expect(filterDiscovery(EXPLORE_ITEMS, 'for-you', '')).toHaveLength(6);
  });
  it('filters by chip', () => {
    expect(filterDiscovery(EXPLORE_ITEMS, 'safety', '').map((i) => i.id)).toEqual(['e1', 'e3', 'e5', 'e6']);
    expect(filterDiscovery(EXPLORE_ITEMS, 'healthcare', '').map((i) => i.id)).toEqual(['e2', 'e4']);
  });
  it('searches title, category and meta, ignoring case and spaces', () => {
    expect(filterDiscovery(EXPLORE_ITEMS, 'for-you', '  GO-BAG ').map((i) => i.id)).toEqual(['e5']);
    expect(filterDiscovery(EXPLORE_ITEMS, 'safety', 'hospital')).toHaveLength(0);
    expect(filterDiscovery(EXPLORE_ITEMS, 'for-you', 'zzz')).toHaveLength(0);
  });
  it('only the Figma article has a body', () => {
    expect(getArticle('while-help-is-on-the-way')?.steps).toHaveLength(4);
    expect(getArticle('go-bag')).toBe(null);
    expect(getArticle(undefined)).toBe(null);
  });
});

describe('masonry', () => {
  it('reproduces the Figma columns', () => {
    const [l, r] = splitColumns(EXPLORE_ITEMS, true);
    expect(l.map((i) => i.id)).toEqual(['e1', 'e2', 'e3']);
    expect(r.map((i) => i.id)).toEqual(['e4', 'e5', 'e6']);
  });
  it('balances columns for filtered lists', () => {
    const [l, r] = splitColumns(filterDiscovery(EXPLORE_ITEMS, 'safety', ''), false);
    expect(l.length + r.length).toBe(4);
    expect(l.map((i) => i.id)).toEqual(['e1', 'e6']);
  });
});
