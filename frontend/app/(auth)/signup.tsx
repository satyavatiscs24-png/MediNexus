import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Mail, UserRound } from 'lucide-react-native';
import { AuthIntro, AuthScreen, Checkbox, FormMessage, TextLink } from '@/components/auth/AuthParts';
import { CountryPrefix } from '@/components/auth/CountryPrefix';
import { Button, Input } from '@/components/ui';
import { signUp } from '@/services/auth';
import { mapAuthError } from '@/services/authErrors';
import { config } from '@/services/config';
import { colors } from '@/theme';
import {
  findCountry,
  isEmail,
  isPasswordStrong,
  isValidFullName,
  isValidPhone,
  toE164,
} from '@/utils/validation';

// Figma 03 · Sign up

type Field = 'name' | 'email' | 'phone' | 'password' | 'confirm';
type Errors = Partial<Record<Field, string>>;

export default function SignUp() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState(findCountry(config.defaultDialCode));
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Figma "Disabled action": the button stays greyed out until everything is filled in.
  const complete =
    name.trim() !== '' && email.trim() !== '' && phone.trim() !== '' && password !== '' && confirm !== '' && agreed;

  const edit = (field: Field, set: (v: string) => void) => (v: string) => {
    set(v);
    setErrors((e) => ({ ...e, [field]: undefined }));
    setFormError(null);
  };

  const onSubmit = async () => {
    const next: Errors = {};
    if (!isValidFullName(name)) next.name = 'Enter your full name.';
    if (!isEmail(email)) next.email = 'Enter a complete email address, such as you@example.com.';
    if (!isValidPhone(phone, country)) next.phone = 'Enter a valid mobile number for the selected country.';
    if (!isPasswordStrong(password)) {
      next.password = 'Use at least 8 characters, upper and lower case letters, and a number or symbol.';
    }
    if (confirm !== password) next.confirm = 'The passwords do not match.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const e164 = toE164(phone, country.dial);
    const lowerEmail = email.trim().toLowerCase();
    setSubmitting(true);
    setFormError(null);
    try {
      await signUp({ fullName: name, email: lowerEmail, phone: e164, password });
      router.push({
        pathname: '/verify-mobile',
        params: { contact: config.otpChannel === 'sms' ? e164 : lowerEmail },
      });
    } catch (err) {
      setFormError(mapAuthError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthScreen title="Join LifeSaver" bodyStyle={styles.body}>
      <AuthIntro
        title="Create Your LifeSaver Account"
        subtitle="A little preparation. A lot more peace of mind."
        subtitleSize={12}
        gap={8}
      />

      <View style={styles.fields}>
        <Input
          label="Full Name"
          placeholder="Enter your full name"
          value={name}
          onChangeText={edit('name', setName)}
          error={errors.name}
          leftIcon={<UserRound size={18} color={colors.textMuted} />}
          autoComplete="name"
          textContentType="name"
          autoCapitalize="words"
        />
        <Input
          label="Email Address"
          placeholder="you@example.com"
          value={email}
          onChangeText={edit('email', setEmail)}
          error={errors.email}
          leftIcon={<Mail size={18} color={colors.textMuted} />}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
        />
        <Input
          label="Mobile Number"
          placeholder={country.example}
          value={phone}
          onChangeText={edit('phone', setPhone)}
          error={errors.phone}
          leftIcon={<CountryPrefix value={country} onChange={setCountry} />}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
        />
        <Input
          label="Password"
          placeholder="Create a strong password"
          value={password}
          onChangeText={edit('password', setPassword)}
          error={errors.password}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
        />
        <Input
          label="Confirm Password"
          placeholder="Enter your password again"
          value={confirm}
          onChangeText={edit('confirm', setConfirm)}
          error={errors.confirm}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
        />
      </View>

      <Checkbox
        checked={agreed}
        onToggle={() => setAgreed((a) => !a)}
        label="I agree to the Terms of Use and Privacy Notice."
      />

      <FormMessage text={formError} />

      <Button
        title={submitting ? 'Creating account...' : 'Create Account'}
        loading={submitting}
        disabled={!complete}
        onPress={onSubmit}
      />
      <TextLink title="Already have an account? Login" onPress={() => router.replace('/login')} />
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16, paddingTop: 6, paddingBottom: 16 },
  fields: { gap: 12, alignSelf: 'stretch' },
});
