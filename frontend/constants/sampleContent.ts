/**
 * SAMPLE CONTENT. Copy and sizes come from the Figma Home (11) and Explore (18) frames.
 * It is static demonstration content, not data from a server. The app labels it as such.
 * Phase 9 replaces the hospital cards with real data from the backend; articles move to a content table later.
 */

export type DiscoveryCategory = 'SAFETY GUIDE' | 'HOSPITAL DISCOVERY' | 'NEARBY HOSPITAL' | 'PREPAREDNESS' | 'HEALTHCARE';
export type ExploreFilter = 'for-you' | 'safety' | 'healthcare';

export interface DiscoveryItem {
  id: string;
  category: DiscoveryCategory;
  title: string;
  meta: string;
  /** Image height in Figma pixels. */
  imageHeight: number;
  /** Column in the Figma frame. */
  column: 0 | 1;
  kind: 'article' | 'hospitals';
  /** Article id opened in the Safety guide screen (kind = article). */
  articleId?: string;
}

/** Figma 11 Home: "Care, closer to you". */
export const HOME_DISCOVERY: readonly DiscoveryItem[] = [
  { id: 'h1', category: 'NEARBY HOSPITAL', title: 'Riverside Medical Center', meta: '1.2 km · Emergency unit', imageHeight: 133, column: 0, kind: 'hospitals' },
  { id: 'h2', category: 'HEALTHCARE', title: 'Know your care essentials', meta: '4 min read', imageHeight: 155, column: 0, kind: 'article', articleId: 'care-essentials' },
  { id: 'h3', category: 'PREPAREDNESS', title: 'Pack a little peace of mind', meta: 'Your emergency kit checklist', imageHeight: 165, column: 1, kind: 'article', articleId: 'emergency-kit' },
  { id: 'h4', category: 'SAFETY GUIDE', title: 'What to do while you wait', meta: '3 min read', imageHeight: 125, column: 1, kind: 'article', articleId: 'while-help-is-on-the-way' },
];

/** Figma 18 Explore: "Ready for the everyday". */
export const EXPLORE_ITEMS: readonly DiscoveryItem[] = [
  { id: 'e1', category: 'SAFETY GUIDE', title: 'Your calm, prepared emergency checklist', meta: '3 min read · Essentials', imageHeight: 182, column: 0, kind: 'article', articleId: 'calm-checklist' },
  { id: 'e2', category: 'HOSPITAL DISCOVERY', title: 'Find the right nearby care', meta: 'Explore local facilities', imageHeight: 128, column: 0, kind: 'hospitals' },
  { id: 'e3', category: 'PREPAREDNESS', title: 'Keep essentials within reach', meta: '2 min read', imageHeight: 165, column: 0, kind: 'article', articleId: 'essentials-within-reach' },
  { id: 'e4', category: 'HEALTHCARE', title: 'Make the most of your next care visit', meta: '4 min read · Care basics', imageHeight: 132, column: 1, kind: 'article', articleId: 'next-care-visit' },
  { id: 'e5', category: 'PREPAREDNESS', title: 'Small steps. More peace of mind.', meta: 'Build your go-bag', imageHeight: 192, column: 1, kind: 'article', articleId: 'go-bag' },
  { id: 'e6', category: 'SAFETY GUIDE', title: 'What to do while help is on the way', meta: '3 min read', imageHeight: 140, column: 1, kind: 'article', articleId: 'while-help-is-on-the-way' },
];

export const EXPLORE_FILTERS: readonly { id: ExploreFilter; label: string }[] = [
  { id: 'for-you', label: 'For you' },
  { id: 'safety', label: 'Safety guides' },
  { id: 'healthcare', label: 'Healthcare' },
];

/** Which categories each Explore chip shows. "For you" shows everything. */
const FILTER_CATEGORIES: Record<ExploreFilter, readonly DiscoveryCategory[] | null> = {
  'for-you': null,
  safety: ['SAFETY GUIDE', 'PREPAREDNESS'],
  healthcare: ['HEALTHCARE', 'HOSPITAL DISCOVERY', 'NEARBY HOSPITAL'],
};

export function filterDiscovery(
  items: readonly DiscoveryItem[],
  filter: ExploreFilter,
  query: string,
): DiscoveryItem[] {
  const allowed = FILTER_CATEGORIES[filter];
  const q = query.trim().toLowerCase();
  return items.filter((it) => {
    if (allowed && !allowed.includes(it.category)) return false;
    if (!q) return true;
    return `${it.title} ${it.category} ${it.meta}`.toLowerCase().includes(q);
  });
}

/* ---------------- Safety guide (Figma 19) ---------------- */

export interface GuideStep {
  title: string;
  body: string;
}
export interface SafetyArticle {
  id: string;
  kicker: string; // "PREPAREDNESS · 3 MIN READ"
  title: string;
  steps: readonly GuideStep[];
  reminder: string;
}

/** Only the article designed in Figma exists. Other cards open a clear "not available yet" state. */
export const SAFETY_ARTICLES: Record<string, SafetyArticle> = {
  'while-help-is-on-the-way': {
    id: 'while-help-is-on-the-way',
    kicker: 'PREPAREDNESS · 3 MIN READ',
    title: 'While help is on the way',
    steps: [
      { title: 'Make your surroundings safe', body: 'Move away from immediate hazards if it is safe to do so. Do not put yourself at risk.' },
      { title: 'Share a clear location', body: 'Have your address, nearest landmark and entrance details ready for the responding team.' },
      { title: 'Gather the essentials', body: 'Keep identification, medication information and an emergency contact accessible.' },
      { title: 'Make access easier', body: 'If safe, unlock the entrance and ask someone to guide the team. Keep your phone nearby.' },
    ],
    reminder: 'General preparation, not medical advice. Always follow local emergency-service instructions.',
  },
};

export const getArticle = (id: string | undefined): SafetyArticle | null =>
  (id && SAFETY_ARTICLES[id]) || null;
