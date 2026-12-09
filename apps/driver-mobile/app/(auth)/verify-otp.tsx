import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ShieldCheck, Smartphone } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { FormInput } from '@/components/FormInput';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { useCountdown } from '@/hooks/useCountdown';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { resendDriverOtp, sendPhoneOtpSignIn, verifyDriverOtp } from '@/services/auth';
import { AuthFailure, mapAuthError } from '@/services/authErrors';
import { maskContact } from '@/services/validation';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

export default function DriverVerifyOtpScreen() {
  const router = useRouter();
  const { refreshDriverStatus } = useDriverAuth();
  const { contact = '', mode = 'signup' } = useLocalSearchParams<{
    contact?: string;
    mode?: 'signup' | 'phone_login';
  }>();

  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const countdown = useCountdown(60);

  useEffect(() => {
    if (!contact) {
      router.replace(DRIVER_ROUTES.signup);
    }
  }, [contact, router]);

  const onVerify = async () => {
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 6) {
      setErrorMsg('Enter all 6 digits of your verification code.');
      return;
    }

    setVerifying(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await verifyDriverOtp(contact, clean, mode);
      if (mode === 'phone_login') {
        await refreshDriverStatus();
      } else {
        setInfoMsg('Account verified! Please sign in to complete your driver registration.');
        router.replace(DRIVER_ROUTES.login);
      }
    } catch (err) {
      const failure = err instanceof AuthFailure ? err : mapAuthError(err);
      setErrorMsg(failure.message);
    } finally {
      setVerifying(false);
    }
  };

  const onResend = async () => {
    if (!countdown.done || resending || !contact) return;
    setResending(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      if (mode === 'phone_login') {
        await sendPhoneOtpSignIn(contact);
      } else {
        await resendDriverOtp(contact);
      }
      setCode('');
      countdown.reset();
      setInfoMsg('A fresh 6-digit code has been dispatched.');
    } catch (err) {
      const failure = err instanceof AuthFailure ? err : mapAuthError(err);
      setErrorMsg(failure.message);
    } finally {
      setResending(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <DriverHeader title="Verify Code" subtitle="6-Digit OTP Verification" showBack />

        <View style={styles.card}>
          <View style={styles.iconRow}>
            <Smartphone size={36} color={colors.primary} />
            <ShieldCheck size={32} color={colors.success} />
          </View>
          <Text style={styles.heading}>Enter Verification Code</Text>
          <Text style={styles.subtext}>
            Enter the 6-digit code sent to {maskContact(contact)}. Codes expire quickly for account safety.
          </Text>

          <FormInput
            label="6-Digit OTP Code"
            value={code}
            onChangeText={(t) => {
              setCode(t.replace(/\D/g, '').slice(0, 6));
              setErrorMsg(null);
            }}
            placeholder="000000"
            keyboardType="number-pad"
            maxLength={6}
          />

          <View style={styles.resendRow}>
            {countdown.done ? (
              <Pressable onPress={onResend} disabled={resending}>
                <Text style={styles.resendActive}>{resending ? 'Sending code...' : 'Resend OTP Code'}</Text>
              </Pressable>
            ) : (
              <Text style={styles.timer}>Resend code in {countdown.label}</Text>
            )}
          </View>

          {infoMsg ? (
            <View style={styles.infoBox}>
              <Text style={styles.infoText}>{infoMsg}</Text>
            </View>
          ) : null}

          {errorMsg ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <PrimaryButton
            label="Verify OTP"
            variant="emergency"
            loading={verifying}
            disabled={code.replace(/\D/g, '').length < 6}
            onPress={onVerify}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg, flexGrow: 1 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  iconRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.lightBlue,
    paddingVertical: spacing.lg,
    borderRadius: radius.card,
  },
  heading: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  subtext: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, lineHeight: 20 },
  resendRow: { alignItems: 'center', paddingVertical: 4 },
  timer: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.textMuted },
  resendActive: { fontFamily: fonts.bold, fontSize: fontSizes.body, color: colors.primary },
  infoBox: { backgroundColor: colors.successTint, borderRadius: radius.input, padding: spacing.md },
  infoText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.success },
  errorBox: {
    backgroundColor: colors.emergencyTint,
    borderWidth: 1,
    borderColor: colors.emergencyBorder,
    borderRadius: radius.input,
    padding: spacing.md,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
});
