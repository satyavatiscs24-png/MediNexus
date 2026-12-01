import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ShieldCheck, Smartphone } from 'lucide-react-native';
import { AuthIntro, AuthScreen, FormMessage, PrivacyNote, SymbolPanel, TextLink } from '@/components/auth/AuthParts';
import { Button, OTPInput } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { useCountdown } from '@/hooks/useCountdown';
import { resendSignupOtp, verifySignupOtp } from '@/services/auth';
import { mapAuthError } from '@/services/authErrors';
import { colors, fonts } from '@/theme';
import { maskContact } from '@/utils/mask';
import { COUNTRIES } from '@/utils/validation';

// Figma 04 · Verify mobile number
// The code goes to the email (default, works on a free Supabase project) or, when
// EXPO_PUBLIC_OTP_CHANNEL=sms and an SMS provider is connected, to the mobile number.

const RESEND_SECONDS = 60;

export default function VerifyMobile() {
  const router = useRouter();
  const toast = useToast();
  const { contact = '' } = useLocalSearchParams<{ contact?: string }>();
  const isEmail = contact.includes('@');
  const dial = COUNTRIES.find((c) => contact.startsWith(c.dial))?.dial ?? '+';

  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [codeWrong, setCodeWrong] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const countdown = useCountdown(RESEND_SECONDS);

  useEffect(() => {
    if (!contact) router.replace('/signup');
  }, [contact, router]);

  const onChangeCode = (next: string) => {
    setCode(next);
    setCodeWrong(false);
    setMessage(null);
  };

  const onVerify = async () => {
    setVerifying(true);
    setMessage(null);
    try {
      await verifySignupOtp(contact, code);
      router.replace({ pathname: '/verified', params: { via: isEmail ? 'email' : 'sms' } });
    } catch (err) {
      const failure = mapAuthError(err);
      setCodeWrong(failure.code === 'otp_invalid');
      setMessage(failure.message);
    } finally {
      setVerifying(false);
    }
  };

  const onResend = async () => {
    if (!countdown.done || resending) return;
    setResending(true);
    setMessage(null);
    try {
      await resendSignupOtp(contact);
      setCode('');
      setCodeWrong(false);
      countdown.reset();
      toast.show('A new code is on its way.', 'success');
    } catch (err) {
      setMessage(mapAuthError(err).message);
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthScreen title={isEmail ? 'Email verification' : 'Mobile verification'}>
      <AuthIntro
        stepLabel="01 / VERIFY"
        title={isEmail ? 'Verify Your Email Address' : 'Verify Your Mobile Number'}
        subtitle={`Enter the 6-digit code sent to ${maskContact(contact, dial)}. It helps us keep your account secure.`}
      />

      <SymbolPanel height={114}>
        <View style={styles.symbols}>
          <Smartphone size={58} color={colors.primary} strokeWidth={1.3} />
          <View style={styles.shield}>
            <ShieldCheck size={38} color={colors.primary} strokeWidth={1.6} />
          </View>
        </View>
      </SymbolPanel>

      <View style={styles.codeBlock}>
        <OTPInput value={code} onChange={onChangeCode} error={codeWrong} editable={!verifying} testID="otp-input" />
        {countdown.done ? (
          <TextLink title={resending ? 'Sending...' : 'Resend code'} onPress={onResend} disabled={resending} />
        ) : (
          <Text style={styles.timer}>Resend code in {countdown.label}</Text>
        )}
      </View>

      <FormMessage text={message} />

      <Button
        title="Verify OTP"
        loading={verifying}
        disabled={code.length < 6}
        onPress={onVerify}
        testID="verify-otp"
      />
      <TextLink
        title={isEmail ? 'Change email address' : 'Change mobile number'}
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/signup'))}
      />
      <PrivacyNote text="Never share your verification code." />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  symbols: { flexDirection: 'row', alignItems: 'flex-end' },
  shield: { marginLeft: -16, marginBottom: 8 },
  codeBlock: { gap: 18, alignSelf: 'stretch' },
  timer: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted, textAlign: 'center' },
});
