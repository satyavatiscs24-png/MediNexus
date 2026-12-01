import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { Ambulance, MapPin } from 'lucide-react-native';
import { colors, fonts } from '@/theme';

/**
 * Illustrative map for the request screen (Figma 12 shows a stylised map with pickup, route and hospital).
 * It is a drawing, not a live map: it never moves and is labelled as such. Real maps need a map provider key (later phase).
 */
export function MapPlaceholder({ height = 140 }: { height?: number }) {
  return (
    <View style={[styles.wrap, { height }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width="100%" height="100%" viewBox="0 0 340 140" preserveAspectRatio="xMidYMid slice">
        <Rect width="340" height="140" fill="#E8EEF6" />
        <Rect x="212" y="14" width="64" height="40" rx="8" fill="#D5EBDD" />
        <Rect x="20" y="86" width="70" height="36" rx="8" fill="#DCE5F1" />
        <Rect x="250" y="84" width="60" height="38" rx="8" fill="#DCE5F1" />
        <Path d="M0 70 H340 M110 0 V140 M230 0 V140 M0 30 H110 M230 110 H340" stroke="#FFFFFF" strokeWidth="9" />
        <Path d="M64 98 L64 70 L170 70 L170 40 L262 40" stroke={colors.primary} strokeWidth="4" strokeDasharray="2 7" strokeLinecap="round" fill="none" />
        <Circle cx="64" cy="98" r="6" fill={colors.surface} stroke={colors.primary} strokeWidth="3" />
      </Svg>
      <View style={[styles.pin, { left: '15%', top: '48%' }]}>
        <MapPin size={22} color={colors.emergency} fill={colors.emergencyTint} />
      </View>
      <View style={[styles.bubble, { left: '47%', top: '22%' }]}>
        <Ambulance size={15} color={colors.surface} />
      </View>
      <View style={styles.label}>
        <Text style={styles.labelText}>Illustration · not a live map</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: 16, overflow: 'hidden', backgroundColor: '#E8EEF6' },
  pin: { position: 'absolute' },
  bubble: { position: 'absolute', width: 28, height: 28, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  label: { position: 'absolute', left: 10, bottom: 8, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 100, paddingHorizontal: 8, paddingVertical: 3 },
  labelText: { fontFamily: fonts.semibold, fontSize: 9, color: colors.textMuted },
});
