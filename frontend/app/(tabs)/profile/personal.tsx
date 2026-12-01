import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Mail, Phone, UserRound } from 'lucide-react-native';
import { Button, Input, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import { ProfileError, updateFullName } from '@/services/profile';
import { colors, fonts, sizes } from '@/theme';
import { isValidFullName } from '@/utils/validation';

/**
 * Personal information (reached from Profile > Personal information).
 * Not a numbered Figma screen: built from the same design system. Only the name is editable here;
 * changing email or mobile needs a re-verification flow, which is not built yet.
 */
export default function PersonalInformation() {
  const router = useRouter();
  const toast = useToast();
  const { userId, fullName, email, phone, status } = useProfile();
  const [draft, setDraft] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const value = draft ?? fullName;
  const valid = isValidFullName(value);
  const changed = value.trim() !== fullName.trim();
  const showError = touched && !valid ? 'Enter your full name (at least 2 characters).' : undefined;

  const save = async () => {
    setTouched(true);
    if (!valid || !changed || !userId || saving) return;
    setSaving(true);
    try {
      await updateFullName(userId, value);
      toast.show('Your name was updated.', 'success');
      router.back();
    } catch (e) {
      toast.show(e instanceof ProfileError ? e.message : 'Could not save your changes. Please try again.', 'error');
      setSaving(false);
    }
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Personal information" backFallback="/profile" />
        <View style={styles.content}>
          <View style={styles.card}>
            <Input
              label="Full name"
              value={value}
              onChangeText={setDraft}
              onBlur={() => setTouched(true)}
              error={showError}
              autoCapitalize="words"
              autoComplete="name"
              textContentType="name"
              editable={!saving && status !== 'loading'}
              leftIcon={<UserRound size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="Email"
              value={email}
              editable={false}
              leftIcon={<Mail size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="Mobile number"
              value={phone || 'Not added'}
              editable={false}
              leftIcon={<Phone size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Text style={styles.hint}>Email and mobile number cannot be changed here yet.</Text>
          </View>
          <Button title="Save changes" loading={saving} disabled={!changed || !valid} onPress={save} />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  content: { paddingHorizontal: sizes.screenPadding, paddingTop: 12, paddingBottom: 24, gap: 18 },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 18, gap: 16 },
  hint: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
});
