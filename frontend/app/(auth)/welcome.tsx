import React from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowRight, Hospital, MapPinned, Zap } from 'lucide-react-native';
import { GradientBackground } from '@/components/brand/GradientBackground';
import { Illustration } from '@/components/brand/Illustration';
import { LifeSaverMark } from '@/components/brand/LifeSaverMark';
import { TextLink } from '@/components/auth/AuthParts';
import { Button, Screen } from '@/components/ui';
import { welcomeIllustration } from '@/assets/images';
import { colors, fonts, fontSizes } from '@/theme';

// Figma 02 · Welcome

const FEATURES = [
  { icon: Zap, label: 'Quick Emergency Assistance' },
  { icon: MapPinned, label: 'Live Ambulance Tracking' },
  { icon: Hospital, label: 'Nearby Hospital Discovery' },
] as const;

export default function Welcome() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  // Figma illustration is 325x250 inside a 260px-high panel with 24px page padding.
  const artWidth = Math.min(325, width - 48);
  const artHeight = (artWidth * 250) / 325;

  return (
    <Screen padded={false}>
      <View style={styles.page}>
        <View style={styles.brand}>
          <LifeSaverMark size={32} />
          <Text style={styles.brandName}>LifeSaver</Text>
        </View>

        <GradientBackground
          direction="horizontal"
          radius={28}
          style={styles.panel}
          stops={[
            { offset: 0, color: colors.lightBlue },
            { offset: 1, color: colors.welcomeGradientEnd },
          ]}
        >
          <Illustration source={welcomeIllustration} width={artWidth} height={artHeight} />
        </GradientBackground>

        <View style={styles.promise}>
          <Text style={styles.title} accessibilityRole="header">
            Help Is Always Within Reach.
          </Text>
          <Text style={styles.body}>
            From the first request to the right care. Your emergency essentials, together in one place.
          </Text>
        </View>

        <View style={styles.features}>
          {FEATURES.map(({ icon: Icon, label }) => (
            <View key={label} style={styles.feature}>
              <Icon size={18} color={colors.primary} />
              <Text style={styles.featureText}>{label}</Text>
            </View>
          ))}
        </View>

        <View style={styles.actions}>
          <Button
            title="Get Started"
            icon={<ArrowRight size={20} color={colors.surface} />}
            onPress={() => router.push('/signup')}
          />
          <TextLink title="Already have an account? Login" onPress={() => router.push('/login')} />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 14, paddingBottom: 18, gap: 19 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandName: { fontFamily: fonts.regular, fontSize: fontSizes.appBar, color: colors.navy },
  panel: { height: 260, alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch' },
  promise: { gap: 11 },
  title: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.welcomeTitle,
    lineHeight: fontSizes.welcomeTitle * 1.15,
    letterSpacing: -1,
    color: colors.navy,
  },
  body: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 13 * 1.55, color: colors.textMuted },
  features: { gap: 12 },
  feature: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  featureText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.text },
  actions: { gap: 14, paddingTop: 5 },
});
