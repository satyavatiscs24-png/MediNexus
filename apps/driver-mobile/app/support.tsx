import React, { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronDown, ChevronUp, Clock, HelpCircle, PhoneCall, Radio, Wrench } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { PrimaryButton } from '@/components/PrimaryButton';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { driverConfig } from '@/services/config';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

export const SUPPORT_FAQS: { q: string; a: string }[] = [
  {
    q: 'Why is my Online switch locked?',
    a: 'Only drivers whose role application is approved, verification status is verified, and account is not suspended in Supabase can switch Online or claim emergency requests.',
  },
  {
    q: 'Real GPS vs Demo GPS',
    a: 'Real GPS reads your device location hardware after permission is granted and sends live fixes marked `gps`. Demo GPS generates simulated coordinates marked `demo` with an amber warning banner. Demo GPS is strictly for testing and demonstrations, never real emergency dispatch.',
  },
  {
    q: 'When can I cancel or reassign an emergency?',
    a: 'You can cancel and return an assignment to the dispatch pool only before picking up the patient (Accepted, En Route to Patient, or Arrived at Pickup). Every cancellation logs an audit reason. Once a patient is onboard, continue directly to the receiving hospital.',
  },
  {
    q: 'Why does Earnings show "-"?',
    a: 'LifeSaver currently runs an emergency coordination workflow with no fare billing or driver payout module in the database (Migrations 001–007), so Earnings displays "-" instead of invented amounts.',
  },
  {
    q: 'What should I do if my vehicle breaks down or medical equipment fails?',
    a: 'If you have a pre-pickup trip, immediately return it to the reassignment pool, switch Offline, and submit a defect report in Report a Vehicle Issue (marking high or critical severity). If a patient needs urgent backup transport, call 108 or 112 right away.',
  },
];

export function formatDeviceClock(now: Date): string {
  return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function dialNumber(number: string, label: string): void {
  void Linking.openURL(`tel:${number}`).catch(() =>
    Alert.alert('Phone Dialer Unavailable', `Please dial ${number} directly for ${label}.`),
  );
}

/** Screen 16: Help & Support */
export default function DriverSupportScreen() {
  const router = useRouter();
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const [deviceNow, setDeviceNow] = useState<Date>(() => new Date());
  const dispatchPhone = driverConfig.dispatchSupportPhone;

  useEffect(() => {
    const timer = setInterval(() => {
      setDeviceNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <DriverHeader title="Help & Support" subtitle="Emergency Helplines & Driver FAQs" />

        <View style={styles.clockStrip}>
          <Clock size={15} color={colors.primary} />
          <Text style={styles.clockText} testID="device-clock-text">
            Device Time: {formatDeviceClock(deviceNow)}
          </Text>
        </View>

        <View style={styles.emergencyCard}>
          <View style={styles.headRow}>
            <PhoneCall size={18} color={colors.emergency} />
            <Text style={styles.emergencyTitle}>India Emergency Helplines</Text>
          </View>
          <Text style={styles.emergencyBody}>
            Use official public emergency services for life-critical assistance or backup dispatch: 108 – Ambulance, 112 – Emergency.
          </Text>
          <View style={styles.helplineRow}>
            <PrimaryButton
              label="108 – Ambulance"
              variant="emergency"
              onPress={() => dialNumber('108', '108 – Ambulance')}
              style={{ flex: 1 }}
            />
            <PrimaryButton
              label="112 – Emergency"
              variant="navy"
              onPress={() => dialNumber('112', '112 – Emergency')}
              style={{ flex: 1 }}
            />
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Fleet Dispatch Contact</Text>
          {dispatchPhone ? (
            <>
              <Text style={styles.bodyText}>Configured Dispatch Number: {dispatchPhone}</Text>
              <PrimaryButton
                label={`Call Dispatch (${dispatchPhone})`}
                variant="primary"
                onPress={() => dialNumber(dispatchPhone, 'Fleet Dispatch Contact')}
              />
            </>
          ) : (
            <Text style={styles.mutedText} testID="dispatch-missing-notice">
              No dispatch contact number is available (`EXPO_PUBLIC_DISPATCH_SUPPORT_PHONE` is not configured). Contact your fleet administrator directly.
            </Text>
          )}
        </View>

        <View style={styles.demoNoticeCard}>
          <View style={styles.headRow}>
            <Radio size={17} color={colors.warning} />
            <Text style={styles.demoNoticeTitle}>Demo GPS Disclaimer</Text>
          </View>
          <Text style={styles.demoNoticeBody}>
            Demo GPS mode sends simulated movement strictly for testing and demonstrations, not for real emergency dispatch. Always enable Real GPS during live duty.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.headRow}>
            <HelpCircle size={18} color={colors.navy} />
            <Text style={styles.sectionTitle}>Driver FAQs</Text>
          </View>
          {SUPPORT_FAQS.map((item, idx) => {
            const expanded = openIndex === idx;
            return (
              <Pressable
                key={item.q}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                onPress={() => setOpenIndex(expanded ? null : idx)}
                style={styles.faqItem}
              >
                <View style={styles.faqHead}>
                  <Text style={styles.faqQ}>{item.q}</Text>
                  {expanded ? (
                    <ChevronUp size={16} color={colors.textMuted} />
                  ) : (
                    <ChevronDown size={16} color={colors.textMuted} />
                  )}
                </View>
                {expanded ? <Text style={styles.faqA}>{item.a}</Text> : null}
              </Pressable>
            );
          })}
        </View>

        <View style={styles.card}>
          <View style={styles.headRow}>
            <Wrench size={18} color={colors.warning} />
            <Text style={styles.sectionTitle}>Vehicle Breakdown or Medical Gear Fault?</Text>
          </View>
          <PrimaryButton
            label="Report a Vehicle Issue"
            variant="outline"
            onPress={() => router.push(DRIVER_ROUTES.vehicleReportIssue)}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg },
  clockStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    backgroundColor: colors.lightBlue,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  clockText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.navy },
  emergencyCard: {
    backgroundColor: colors.emergencyTint,
    borderColor: colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  emergencyTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.emergency },
  emergencyBody: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.text, lineHeight: 20 },
  helplineRow: { flexDirection: 'row', gap: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  demoNoticeCard: {
    backgroundColor: colors.simulationBg,
    borderColor: colors.simulationBorder,
    borderWidth: 1,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  demoNoticeTitle: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.warning },
  demoNoticeBody: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.text, lineHeight: 19 },
  sectionTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy },
  bodyText: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.text },
  mutedText: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, lineHeight: 20 },
  faqItem: {
    backgroundColor: colors.background,
    borderRadius: radius.input,
    padding: spacing.md,
    gap: spacing.xs,
  },
  faqHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  faqQ: { flex: 1, fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.navy },
  faqA: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.text, lineHeight: 19 },
});
