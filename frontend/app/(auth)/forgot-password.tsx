import React, { useState } from 'react';
import { useRouter } from 'expo-router';
import { KeyRound, Mail } from 'lucide-react-native';
import { AuthIntro, AuthScreen, FormMessage, PrivacyNote, SymbolPanel, TextLink } from '@/components/auth/AuthParts';
import { Button, Input } from '@/components/ui';
import { requestPasswordReset } from '@/services/auth';
import { mapAuthError } from '@/services/authErrors';
import { colors } from '@/theme';
import { classifyIdentifier } from '@/utils/validation';

// Figma 07 · Forgot password

export default function ForgotPassword() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const onSend = async () => {
    if (classifyIdentifier(identifier) === 'invalid') {
      setError('Enter the email or mobile number you registered with.');
      return;
    }
    setSending(true);
    setFormError(null);
    try {
      const { contact } = await requestPasswordReset(identifier);
      router.push({ pathname: '/reset-verify', params: { contact } });
    } catch (err) {
      setFormError(mapAuthError(err).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <AuthScreen title="Account recovery" bodyStyle={{ gap: 30 }}>
      <AuthIntro
        stepLabel="01 / RECOVER"
        title="Forgot your password?"
        subtitle="It happens. Enter your registered email or mobile number and we’ll send a reset code."
      />

      <SymbolPanel height={140}>
        <KeyRound size={64} color={colors.primary} strokeWidth={1.2} />
      </SymbolPanel>

      <Input
        label="Registered email or mobile"
        placeholder="you@example.com"
        value={identifier}
        onChangeText={(v) => {
          setIdentifier(v);
          setError(undefined);
          setFormError(null);
        }}
        error={error}
        leftIcon={<Mail size={18} color={colors.textMuted} />}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
      />

      <FormMessage text={formError} />

      <Button title="Send Reset Code" loading={sending} onPress={onSend} testID="send-reset" />
      <TextLink title="Back to Login" onPress={() => router.replace('/login')} />
      <PrivacyNote text="Reset codes are private. Don’t share them." />
    </AuthScreen>
  );
}
