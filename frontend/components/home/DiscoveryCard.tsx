import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { DiscoveryItem } from '@/constants/sampleContent';
import { discoveryImages } from '@/assets/images';
import { colors, fonts } from '@/theme';
import { ImageStandIn } from './ImageStandIn';

/** Pinterest-style card (Figma "Discovery card": r20, image, 9px category, 13px bold title, 10px meta). */
export function DiscoveryCard({
  item,
  imageHeight,
  onPress,
}: {
  item: DiscoveryItem;
  imageHeight: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.category.toLowerCase()}: ${item.title}. ${item.meta}`}
      style={({ pressed }) => [styles.shadow, pressed && styles.pressed]}
    >
      <View style={styles.card}>
        <ImageStandIn id={item.id} category={item.category} height={imageHeight} source={discoveryImages[item.id]} />
        <View style={styles.content}>
          <Text style={styles.category}>{item.category}</Text>
          <Text style={styles.title}>{item.title}</Text>
          <Text style={styles.meta}>{item.meta}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shadow: {
    borderRadius: 20,
    backgroundColor: colors.surface,
    shadowColor: colors.navy,
    shadowOpacity: 0.04,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  pressed: { opacity: 0.9 },
  card: { borderRadius: 20, overflow: 'hidden', backgroundColor: colors.surface },
  content: { padding: 12, gap: 7 },
  category: { fontFamily: fonts.regular, fontSize: 9, letterSpacing: 0.6, color: colors.primary },
  title: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 17.5, color: colors.navy },
  meta: { fontFamily: fonts.regular, fontSize: 10, color: colors.textMuted },
});
