import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check, Lock, Mail, Phone, User } from 'lucide-react-native';
import { DriverHeader } from '@/components/DriverHeader';
import { FormInput } from '@/components/FormInput';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { signUpDriverAccount } from '@/services/auth';
import { AuthFailure, mapAuthError } from '@/services/authErrors';
import { driverConfig } from '@/services/config';
import {
  COUNTRIES,
  findCountry,
  isEmail,
  isPasswordStrong,
  isValidFullName,
  isValidPhone,
  passwordRules,
  toE164,
} from '@/services/validation';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

export default function DriverSignupScreen() {
  const router = useRouter();
  const { configured } = useDriverAuth();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [dialCode, setDialCode] = useState(driverConfig.defaultDialCode);
  const [phoneNational, setPhoneNational] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const country = useMemo(() => findCountry(dialCode), [dialCode]);
  const rules = useMemo(() => passwordRules(password), [password]);

  const cycleCountry = () => {
    const idx = COUNTRIES.findIndex((c) => c.dial === dialCode);
    const next = COUNTRIES[(idx + 1) % COUNTRIES.length];
    setDialCode(next.dial);
  };

  const onSignup = async () => {
    setErrorMsg(null);
    if (!isValidFullName(fullName)) {
      setErrorMsg('Enter your full legal name (at least 2 characters).');
      return;
    }
    if (!isEmail(email)) {
      setErrorMsg('Enter a valid email address.');
      return;
    }
    if (!isValidPhone(phoneNational, country)) {
      setErrorMsg(`Enter a valid ${country.name} mobile number (${country.minDigits} digits).`);
      return;
    }
    if (!isPasswordStrong(password)) {
      setErrorMsg('Password must be 8+ characters with uppercase, lowercase, and a number or symbol.');
      return;
    }

    setSubmitting(true);
    try {
      const e164Phone = toE164(phoneNational, country.dial);
      const { contact } = await signUpDriverAccount({
        fullName,
        email,
        phone: e164Phone,
        password,
      });
      router.push({ pathname: DRIVER_ROUTES.verifyOtp, params: { contact, mode: 'signup' } });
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
          <DriverHeader title="Driver Sign Up" subtitle="Step 1 of 2 · Account & OTP Verification" showBack />

          <View style={styles.card}>
            <Text style={styles.heading}>Create Driver Account</Text>
            <Text style={styles.subtext}>
              After verifying your 6-digit code ({driverConfig.otpChannel.toUpperCase()} OTP), you will submit licence and ambulance details for admin approval.
            </Text>

            <FormInput
              label="Full Name"
              value={fullName}
              onChangeText={(t) => {
                setFullName(t);
                setErrorMsg(null);
              }}
              placeholder="e.g. Rohit Kumar"
              autoCapitalize="words"
              leftAdornment={<User size={17} color={colors.textMuted} />}
            />

            <FormInput
              label="Email Address"
              value={email}
              onChangeText={(t) => {
                setEmail(t);
                setErrorMsg(null);
              }}
              placeholder="driver@hospital.org"
              keyboardType="email-address"
              leftAdornment={<Mail size={17} color={colors.textMuted} />}
            />

            <FormInput
              label="Mobile Number"
              value={phoneNational}
              onChangeText={(t) => {
                setPhoneNational(t);
                setErrorMsg(null);
              }}
              placeholder={country.example}
              keyboardType="phone-pad"
              leftAdornment={
                <Pressable onPress={cycleCountry} style={styles.dialChip}>
                  <Phone size={14} color={colors.navy} />
                  <Text style={styles.dialText}>{country.dial}</Text>
                </Pressable>
              }
              helper={`Tap code to switch country (${country.name})`}
            />

            <FormInput
              label="Password"
              value={password}
              onChangeText={(t) => {
                setPassword(t);
                setErrorMsg(null);
              }}
              placeholder="Create a strong password"
              secureTextEntry
              leftAdornment={<Lock size={17} color={colors.textMuted} />}
            />

            <View style={styles.rulesBox}>
              {[
                { ok: rules.length, text: 'At least 8 characters' },
                { ok: rules.letters, text: 'Upper and lowercase letters' },
                { ok: rules.numberOrSymbol, text: 'At least one number or symbol' },
              ].map((r) => (
                <View key={r.text} style={styles.ruleRow}>
                  <Check size={14} color={r.ok ? colors.success : colors.placeholder} />
                  <Text style={[styles.ruleText, r.ok && styles.ruleOk]}>{r.text}</Text>
                </View>
              ))}
            </View>

            {errorMsg ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <PrimaryButton
              label="Create Account & Send OTP"
              variant="emergency"
              loading={submitting}
              disabled={!configured}
              onPress={onSignup}
            />

            <Pressable onPress={() => router.replace(DRIVER_ROUTES.login)} style={styles.footerLink}>
              <Text style={styles.footerText}>
                Already registered? <Text style={styles.footerBold}>Sign In</Text>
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
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  heading: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  subtext: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted, lineHeight: 20 },
  dialChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.background,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.input - 4,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dialText: { fontFamily: fonts.bold, fontSize: fontSizes.label, color: colors.navy },
  rulesBox: { gap: 4, backgroundColor: colors.background, borderRadius: radius.input, padding: spacing.md },
  ruleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  ruleText: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted },
  ruleOk: { fontFamily: fonts.semibold, color: colors.success },
  errorBox: {
    backgroundColor: colors.emergencyTint,
    borderWidth: 1,
    borderColor: colors.emergencyBorder,
    borderRadius: radius.input,
    padding: spacing.md,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  footerLink: { alignItems: 'center', paddingTop: spacing.xs },
  footerText: { fontFamily: fonts.regular, fontSize: fontSizes.body, color: colors.textMuted },
  footerBold: { fontFamily: fonts.bold, color: colors.primary },
});
