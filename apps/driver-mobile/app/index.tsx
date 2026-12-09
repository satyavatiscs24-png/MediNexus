import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ambulance, HeartPulse, ShieldCheck } from 'lucide-react-native';
import { PrimaryButton } from '@/components/PrimaryButton';
import { SimulationBanner } from '@/components/SimulationBanner';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

/** Screen 1: LifeSaver Driver Splash — "Drive. Save. Care." */
export default function DriverSplashScreen() {
  const router = useRouter();

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.container}>
        <SimulationBanner mode="demo" />

        <View style={styles.heroCard}>
          <View style={styles.heartBadge}>
            <HeartPulse size={38} color={colors.surface} strokeWidth={2.2} />
          </View>
          <Text style={styles.brand}>LifeSaver</Text>
          <Text style={styles.roleTag}>Ambulance Driver Console</Text>
          <Text style={styles.tagline}>Drive. Save. Care.</Text>

          <View style={styles.ambulanceIllustration}>
            <Ambulance size={64} color={colors.navy} strokeWidth={1.7} />
            <Text style={styles.illustrationCaption}>Rapid emergency dispatch · Live route guidance</Text>
          </View>
        </View>

        <View style={styles.featureStrip}>
          <ShieldCheck size={18} color={colors.success} />
          <Text style={styles.featureText}>
            Verified driver onboarding, atomic request claiming, and coordinated hospital handoffs.
          </Text>
        </View>

        <View style={styles.actions}>
          <PrimaryButton
            label="Get Started"
            variant="emergency"
            onPress={() => router.push(DRIVER_ROUTES.signup)}
          />
          <PrimaryButton
            label="Sign In"
            variant="outline"
            onPress={() => router.push(DRIVER_ROUTES.login)}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  container: {
    flexGrow: 1,
    padding: spacing.xl,
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.sheet,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xxl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  heartBadge: {
    width: 76,
    height: 76,
    borderRadius: 24,
    backgroundColor: colors.emergency,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  brand: {
    fontFamily: fonts.bold,
    fontSize: fontSizes.splashTitle,
    color: colors.navy,
  },
  roleTag: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.label,
    color: colors.primary,
    backgroundColor: colors.lightBlue,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  tagline: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.cardTitle,
    color: colors.textMuted,
    marginTop: 2,
  },
  ambulanceIllustration: {
    width: '100%',
    marginTop: spacing.lg,
    backgroundColor: colors.background,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
  },
  illustrationCaption: {
    fontFamily: fonts.semibold,
    fontSize: fontSizes.label,
    color: colors.textMuted,
    textAlign: 'center',
  },
  featureStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.successTint,
    borderRadius: radius.card,
    padding: spacing.md,
  },
  featureText: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: fontSizes.label,
    color: colors.navy,
    lineHeight: 18,
  },
  actions: { gap: spacing.md },
});
