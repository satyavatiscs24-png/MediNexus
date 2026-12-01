import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { GradientBackground } from '@/components/brand/GradientBackground';
import { Illustration } from '@/components/brand/Illustration';
import { LifeSaverMark } from '@/components/brand/LifeSaverMark';
import { splashIllustration } from '@/assets/images';
import { useAuth } from '@/context/AuthContext';
import { colors, fonts, fontSizes } from '@/theme';

// Figma 01 · Splash

const MIN_SPLASH_MS = 2200;

/** Three dots that pulse in turn (Figma shows the static 30x6 loading indicator). */
function LoadingDots() {
  const values = useRef([0, 1, 2].map(() => new Animated.Value(0.35))).current;
  useEffect(() => {
    const loops = values.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 160),
          Animated.timing(v, { toValue: 1, duration: 420, useNativeDriver: true }),
          Animated.timing(v, { toValue: 0.35, duration: 420, useNativeDriver: true }),
        ]),
      ),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [values]);

  return (
    <View style={styles.dots} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {values.map((v, i) => (
        <Animated.View key={i} style={[styles.dot, { opacity: v }]} />
      ))}
    </View>
  );
}

export default function Splash() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { session, loading } = useAuth();
  const [minElapsed, setMinElapsed] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setMinElapsed(true), MIN_SPLASH_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!minElapsed || loading) return;
    router.replace(session ? '/home' : '/welcome');
  }, [minElapsed, loading, session, router]);

  // Figma illustration is 345x295 inside 24px side padding.
  const artWidth = Math.min(345, width - 48);
  const artHeight = (artWidth * 295) / 345;

  return (
    <GradientBackground
      style={styles.fill}
      stops={[
        { offset: 0, color: colors.navy },
        { offset: 0.55, color: colors.splashMid },
        { offset: 1, color: colors.primary },
      ]}
    >
      <StatusBar style="light" />
      {/* Soft glow behind the illustration (Figma "Atmosphere": 650px, left -150, top 210). Opacity is estimated. */}
      <Svg style={styles.glow} width={650} height={650} pointerEvents="none">
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.16} />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="650" height="650" fill="url(#glow)" />
      </Svg>

      <View style={[styles.content, { paddingTop: insets.top + 72, paddingBottom: insets.bottom + 32 }]}>
        <LifeSaverMark size={70} variant="light" />
        <View style={styles.promise}>
          <Text style={styles.brand} accessibilityRole="header">
            LifeSaver
          </Text>
          <Text style={styles.tagline}>Every Second Can Save a Life.</Text>
        </View>
        <Illustration source={splashIllustration} width={artWidth} height={artHeight} />
        <View style={styles.loading}>
          <LoadingDots />
          <Text style={styles.caption}>CARE, CONNECTED.</Text>
        </View>
      </View>
    </GradientBackground>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  glow: { position: 'absolute', left: -150, top: 210 },
  content: { flex: 1, alignItems: 'center', gap: 22, paddingHorizontal: 24 },
  promise: { alignItems: 'center', gap: 12, alignSelf: 'stretch' },
  brand: {
    fontFamily: fonts.regular,
    fontSize: fontSizes.splashTitle,
    letterSpacing: -1.7,
    color: colors.surface,
  },
  tagline: { fontFamily: fonts.regular, fontSize: 16, color: colors.splashSubtitle, textAlign: 'center' },
  loading: { alignItems: 'center', gap: 15, paddingTop: 16, alignSelf: 'stretch' },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.surface },
  caption: { fontFamily: fonts.regular, fontSize: 11, letterSpacing: 1.2, color: colors.splashCaption },
});
