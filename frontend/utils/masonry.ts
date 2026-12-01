/** Two-column masonry used by the Pinterest-style discovery cards (Figma Home and Explore). */

export interface MasonryItem {
  /** Image height in Figma pixels. */
  imageHeight: number;
  /** Column used in the Figma frame (0 = left, 1 = right). */
  column: 0 | 1;
}

/**
 * Splits items into two columns.
 * `keepFigmaColumns` reproduces the Figma arrangement exactly. When the list is filtered or searched,
 * pass false and the next card goes into the currently shorter column so there are no big gaps.
 */
export function splitColumns<T extends MasonryItem>(items: readonly T[], keepFigmaColumns: boolean): [T[], T[]] {
  const cols: [T[], T[]] = [[], []];
  const heights = [0, 0];
  for (const item of items) {
    const target = keepFigmaColumns ? item.column : heights[0] <= heights[1] ? 0 : 1;
    cols[target].push(item);
    heights[target] += item.imageHeight + 90; // ~90px of text under every image
  }
  return cols;
}
