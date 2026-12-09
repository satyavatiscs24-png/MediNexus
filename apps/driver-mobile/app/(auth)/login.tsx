import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Lock, Phone, ShieldAlert } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { FormInput } from '@/components/FormInput';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { sendPhoneOtpSignIn, signInDriver } from '@/services/auth';
import { AuthFailure, mapAuthError } from '@/services/authErrors';
import { classifyIdentifier } from '@/services/validation';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

export default function DriverLoginScreen() {
  const router = useRouter();
  const { configured, refreshDriverStatus } = useDriverAuth();

  const [loginMode, setLoginMode] = useState<'password' | 'phone_otp'>('password');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const onSubmit = async () => {
    setErrorMsg(null);
    const kind = classifyIdentifier(identifier);
    if (loginMode === 'phone_otp' && kind !== 'phone') {
      setErrorMsg('Enter your registered mobile number (e.g. 9876543210 or +919876543210).');
      return;
    }
    if (loginMode === 'password' && kind === 'invalid') {
      setErrorMsg('Enter a valid email address or mobile number.');
      return;
    }
    if (loginMode === 'password' && password.length < 6) {
      setErrorMsg('Enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (loginMode === 'phone_otp') {
        const contact = await sendPhoneOtpSignIn(identifier);
        router.push({ pathname: DRIVER_ROUTES.verifyOtp, params: { contact, mode: 'phone_login' } });
      } else {
        await signInDriver(identifier, password);
        await refreshDriverStatus();
      }
    } catch (err) {
      const failure = err instanceof AuthFailure ? err : mapAuthError(err);
      setErrorMsg(failure.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <DriverHeader title="Sign In" subtitle="LifeSaver Driver Console" showBack />

          {!configured ? (
            <View style={styles.configWarn}>
              <ShieldAlert size={18} color={colors.warning} />
              <Text style={styles.configWarnText}>
                Supabase environment variables are missing. Add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` to `apps/driver-mobile/.env`.
              </Text>
            </View>
          ) : null}

          <View style={styles.card}>
            <Text style={styles.heading}>Welcome Back</Text>
            <Text style={styles.subtext}>Sign in with your driver account credentials.</Text>

            <View style={styles.modeSwitch}>
              <Pressable
                onPress={() => {
                  setLoginMode('password');
                  setErrorMsg(null);
                }}
                style={[styles.modeTab, loginMode === 'password' && styles.modeTabActive]}
              >
                <Text style={[styles.modeText, loginMode === 'password' && styles.modeTextActive]}>
                  Password Login
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setLoginMode('phone_otp');
                  setErrorMsg(null);
                }}
                style={[styles.modeTab, loginMode === 'phone_otp' && styles.modeTabActive]}
              >
                <Text style={[styles.modeText, loginMode === 'phone_otp' && styles.modeTextActive]}>
                  Phone OTP
                </Text>
              </Pressable>
            </View>

            <FormInput
              label={loginMode === 'phone_otp' ? 'Mobile Number' : 'Email or Mobile Number'}
              value={identifier}
              onChangeText={(t) => {
                setIdentifier(t);
                setErrorMsg(null);
              }}
              placeholder={loginMode === 'phone_otp' ? '+91 98765 43210' : 'driver@example.com or 9876543210'}
              keyboardType={loginMode === 'phone_otp' ? 'phone-pad' : 'email-address'}
              leftAdornment={<Phone size={17} color={colors.textMuted} />}
            />

            {loginMode === 'password' ? (
              <FormInput
                label="Password"
                value={password}
                onChangeText={(t) => {
                  setPassword(t);
                  setErrorMsg(null);
                }}
                placeholder="Enter your password"
                secureTextEntry
                leftAdornment={<Lock size={17} color={colors.textMuted} />}
              />
            ) : null}

            {errorMsg ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <PrimaryButton
              label={loginMode === 'phone_otp' ? 'Send 6-Digit OTP' : 'Sign In'}
              variant="emergency"
              loading={submitting}
              disabled={!configured}
              onPress={onSubmit}
            />

            <Pressable onPress={() => router.push(DRIVER_ROUTES.signup)} style={styles.footerLink}>
              <Text style={styles.footerText}>
                New ambulance driver? <Text style={styles.footerBold}>Register & Verify</Text>
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg, flexGrow: 1 },
  configWarn: {
    flexDirection: 'row',
    gap: spacing.sm,
    backgroundColor: colors.warningTint,
    borderWidth: 1,
    borderColor: '#F3D08A',
    borderRadius: radius.card,
    padding: spacing.md,
  },
  configWarnText: { flex: 1, fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.warning, lineHeight: 18 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  heading: { fontFamily: fonts.bold, fontSize: fontSizes.authTitle, color: colors.navy },
  subtext: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: colors.background,
    borderRadius: radius.input,
    padding: 4,
    gap: 4,
  },
  modeTab: { flex: 1, paddingVertical: 10, borderRadius: radius.input - 2, alignItems: 'center' },
  modeTabActive: { backgroundColor: colors.surface },
  modeText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.textMuted },
  modeTextActive: { color: colors.navy },
  errorBox: {
    backgroundColor: colors.emergencyTint,
    borderWidth: 1,
    borderColor: colors.emergencyBorder,
    borderRadius: radius.input,
    padding: spacing.md,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  footerLink: { alignItems: 'center', paddingTop: spacing.sm },
  footerText: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted },
  footerBold: { fontFamily: fonts.bold, color: colors.primary },
});
