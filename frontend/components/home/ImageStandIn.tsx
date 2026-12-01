import React from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { ClipboardList, HeartHandshake, Hospital, ShieldCheck } from 'lucide-react-native';
import type { DiscoveryCategory } from '@/constants/sampleContent';
import { colors } from '@/theme';

/**
 * Photo for a discovery card. The Figma editorial photographs could not be downloaded in the build
 * environment, so a tinted gradient with the category icon stands in. To use the real photos, export them
 * from Figma and register them in `assets/images/index.ts` (`discoveryImages`).
 */
const TINTS: Record<DiscoveryCategory, [string, string]> = {
  'SAFETY GUIDE': ['#2563EB', '#7FB0FF'],
  'HOSPITAL DISCOVERY': ['#102A43', '#3B6EA5'],
  'NEARBY HOSPITAL': ['#102A43', '#3B6EA5'],
  PREPAREDNESS: ['#16A36A', '#8EDDBB'],
  HEALTHCARE: ['#4F7CCB', '#BCD6FF'],
};

function CategoryIcon({ category }: { category: DiscoveryCategory }) {
  const props = { size: 40, color: colors.surface, strokeWidth: 1.6 };
  if (category === 'SAFETY GUIDE') return <ShieldCheck {...props} />;
  if (category === 'PREPAREDNESS') return <ClipboardList {...props} />;
  if (category === 'HEALTHCARE') return <HeartHandshake {...props} />;
  return <Hospital {...props} />;
}

export function ImageStandIn({
  id,
  category,
  height,
  source,
}: {
  id: string;
  category: DiscoveryCategory;
  height: number;
  source?: ImageSourcePropType | null;
}) {
  if (source) return <Image source={source} style={{ width: '100%', height }} resizeMode="cover" accessibilityIgnoresInvertColors />;
  const [from, to] = TINTS[category];
  const gid = `g-${id}`;
  return (
    <View style={{ width: '100%', height }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={from} />
            <Stop offset="1" stopColor={to} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gid})`} />
      </Svg>
      <View style={styles.center}>
        <View style={styles.badge}>
          <CategoryIcon category={category} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  badge: { opacity: 0.92 },
});
