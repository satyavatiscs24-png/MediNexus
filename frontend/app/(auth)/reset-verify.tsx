import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MailCheck } from 'lucide-react-native';
import { AuthIntro, AuthScreen, FormMessage, SymbolPanel, TextLink } from '@/components/auth/AuthParts';
import { Button, OTPInput } from '@/components/ui';
import { useToast } from '@/context/ToastContext';
import { useCountdown } from '@/hooks/useCountdown';
import { requestPasswordReset, verifyRecoveryOtp } from '@/services/auth';
import { mapAuthError } from '@/services/authErrors';
import { colors, fonts } from '@/theme';
import { maskContact } from '@/utils/mask';
import { COUNTRIES } from '@/utils/validation';

// Figma 08 · Reset verification code

const RESEND_SECONDS = 60;

export default function ResetVerify() {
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
    if (!contact) router.replace('/forgot-password');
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
      await verifyRecoveryOtp(contact, code);
      router.replace('/new-password');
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
      await requestPasswordReset(contact);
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
    <AuthScreen title="Account recovery">
      <AuthIntro
        stepLabel="02 / VERIFY"
        title={isEmail ? 'Check your inbox' : 'Check your messages'}
        subtitle={`If an account matches ${maskContact(contact, dial)}, a 6-digit reset code is on its way.`}
      />

      <SymbolPanel height={114}>
        <MailCheck size={56} color={colors.primary} strokeWidth={1.3} />
      </SymbolPanel>

      <OTPInput value={code} onChange={onChangeCode} error={codeWrong} editable={!verifying} testID="reset-otp-input" />

      {countdown.done ? (
        <TextLink title={resending ? 'Sending...' : 'Resend code'} onPress={onResend} disabled={resending} />
      ) : (
        <Text style={styles.timer}>Resend code in {countdown.label}</Text>
      )}

      <FormMessage text={message} />

      <Button
        title="Verify Reset Code"
        loading={verifying}
        disabled={code.length < 6}
        onPress={onVerify}
        testID="verify-reset"
      />
      <TextLink
        title="Change email or mobile"
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/forgot-password'))}
      />
      <View>
        <Text style={styles.hint}>
          Can’t find it? Check your spam folder, or request another code when the timer ends.
        </Text>
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  timer: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted, textAlign: 'center' },
  hint: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 11 * 1.55, color: colors.textMuted },
});
