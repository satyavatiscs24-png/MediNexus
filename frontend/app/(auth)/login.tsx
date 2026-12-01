import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { HeartHandshake, UserRound } from 'lucide-react-native';
import { AuthIntro, AuthScreen, FormMessage, PrivacyNote, TextLink } from '@/components/auth/AuthParts';
import { Button, Input } from '@/components/ui';
import { resendSignupOtp, signIn } from '@/services/auth';
import { mapAuthError } from '@/services/authErrors';
import { config } from '@/services/config';
import { colors, fonts } from '@/theme';
import { classifyIdentifier, identifierToPhone } from '@/utils/validation';

// Figma 06 · Login

export default function Login() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ identifier?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onLogin = async () => {
    const kind = classifyIdentifier(identifier);
    const next: typeof errors = {};
    if (kind === 'invalid') next.identifier = 'Enter your email address or mobile number.';
    if (password.length === 0) next.password = 'Enter your password.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSubmitting(true);
    setFormError(null);
    try {
      await signIn(identifier, password);
      router.replace('/home');
    } catch (err) {
      const failure = mapAuthError(err);
      if (failure.code === 'not_confirmed') {
        // The account exists but was never verified: send a fresh code and continue verification.
        const contact =
          kind === 'email' ? identifier.trim().toLowerCase() : identifierToPhone(identifier, config.defaultDialCode);
        try {
          await resendSignupOtp(contact);
        } catch {
          // The verify screen lets the person request another code.
        }
        router.push({ pathname: '/verify-mobile', params: { contact } });
        return;
      }
      setFormError(failure.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthScreen title="Login">
      <AuthIntro
        stepLabel="WELCOME HOME"
        title="Welcome Back!"
        subtitle="Your connection to care, whenever you need it."
      />

      <View style={styles.credentials}>
        <Input
          label="Email or mobile number"
          placeholder="Enter your email or mobile"
          value={identifier}
          onChangeText={(v) => {
            setIdentifier(v);
            setErrors((e) => ({ ...e, identifier: undefined }));
            setFormError(null);
          }}
          error={errors.identifier}
          leftIcon={<UserRound size={18} color={colors.textMuted} />}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          keyboardType="email-address"
        />
        <Input
          label="Password"
          placeholder="Enter your password"
          value={password}
          onChangeText={(v) => {
            setPassword(v);
            setErrors((e) => ({ ...e, password: undefined }));
            setFormError(null);
          }}
          error={errors.password}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
        />
        <Pressable
          onPress={() => router.push('/forgot-password')}
          hitSlop={8}
          accessibilityRole="link"
          style={styles.forgot}
        >
          <Text style={styles.forgotText}>Forgot Password?</Text>
        </Pressable>
      </View>

      <View style={styles.actions}>
        <FormMessage text={formError} />
        <Button
          title="Login"
          loading={submitting}
          onPress={onLogin}
          testID="login-button"
        />
        <TextLink title="New to LifeSaver? Sign Up" onPress={() => router.replace('/signup')} />
      </View>

      <View style={styles.reassurance}>
        <HeartHandshake size={30} color={colors.primary} />
        <Text style={styles.reassuranceText}>
          One account. Your requests, trips and care essentials in one place.
        </Text>
      </View>

      <PrivacyNote text="Your details stay private and protected." />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  credentials: { gap: 18, alignSelf: 'stretch' },
  forgot: { alignSelf: 'flex-end' },
  forgotText: { fontFamily: fonts.regular, fontSize: 12, color: colors.primary },
  actions: { gap: 18, alignSelf: 'stretch' },
  reassurance: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 18,
    borderRadius: 20,
    backgroundColor: colors.lightBlue,
    alignSelf: 'stretch',
  },
  reassuranceText: { flex: 1, fontFamily: fonts.regular, fontSize: 12, lineHeight: 12 * 1.55, color: colors.text },
});
