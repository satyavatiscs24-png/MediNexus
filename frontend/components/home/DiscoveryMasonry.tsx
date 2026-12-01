import React from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import type { DiscoveryItem } from '@/constants/sampleContent';
import { artboards, sizes } from '@/theme';
import { splitColumns } from '@/utils/masonry';
import { DiscoveryCard } from './DiscoveryCard';

const GAP = 12;

/**
 * Two-column masonry. Image heights are Figma values for a 393px-wide frame and are scaled to the
 * real screen width, so the compact (360) and large (412) variants keep the same proportions.
 */
export function DiscoveryMasonry({
  items,
  keepFigmaColumns,
  columnGap = 12,
  onOpen,
}: {
  items: readonly DiscoveryItem[];
  keepFigmaColumns: boolean;
  columnGap?: number;
  onOpen: (item: DiscoveryItem) => void;
}) {
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, 560) - sizes.screenPadding * 2;
  const figmaContentWidth = artboards.standard.width - sizes.screenPadding * 2;
  const scale = contentWidth / figmaContentWidth;
  const cols = splitColumns(items, keepFigmaColumns);

  return (
    <View style={[styles.row, { gap: GAP }]}>
      {cols.map((col, i) => (
        <View key={i} style={[styles.col, { gap: columnGap }]}>
          {col.map((item) => (
            <DiscoveryCard
              key={item.id}
              item={item}
              imageHeight={Math.round(item.imageHeight * scale)}
              onPress={() => onOpen(item)}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  col: { flex: 1 },
});
