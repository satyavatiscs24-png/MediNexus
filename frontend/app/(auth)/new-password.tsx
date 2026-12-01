import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { AuthIntro, AuthScreen, FormMessage, PasswordRequirements, PrivacyNote } from '@/components/auth/AuthParts';
import { Button, Input } from '@/components/ui';
import { useAuth } from '@/context/AuthContext';
import { setNewPassword } from '@/services/auth';
import { mapAuthError } from '@/services/authErrors';
import { config } from '@/services/config';
import { isPasswordStrong } from '@/utils/validation';

// Figma 09 · New password
// Reached only after the reset code was verified, which gives a short session for this one step.

export default function NewPassword() {
  const router = useRouter();
  const { session, loading } = useAuth();
  const finished = useRef(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Without a verified reset session there is nothing to reset. (Skipped in the dev preview mode.)
  useEffect(() => {
    if (finished.current || config.devBypassAuth) return;
    if (!loading && !session) router.replace('/forgot-password');
  }, [loading, session, router]);

  const onSave = async () => {
    const next: typeof errors = {};
    if (!isPasswordStrong(password)) next.password = 'Use at least 8 characters, upper and lower case letters, and a number or symbol.';
    if (confirm !== password) next.confirm = 'The passwords do not match.';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    setFormError(null);
    finished.current = true; // signing out below must not bounce this screen back to "Forgot password"
    try {
      await setNewPassword(password);
      router.replace('/reset-success');
    } catch (err) {
      finished.current = false;
      setFormError(mapAuthError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AuthScreen title="Account recovery">
      <AuthIntro
        stepLabel="03 / RESET"
        title="A fresh start. A stronger password."
        subtitle="Choose a new password that you haven’t used for this account before."
      />

      <Input
        label="New Password"
        placeholder="Enter a new password"
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          setErrors((e) => ({ ...e, password: undefined }));
          setFormError(null);
        }}
        error={errors.password}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <Input
        label="Confirm New Password"
        placeholder="Enter it again"
        value={confirm}
        onChangeText={(v) => {
          setConfirm(v);
          setErrors((e) => ({ ...e, confirm: undefined }));
          setFormError(null);
        }}
        error={errors.confirm}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
      />

      <PasswordRequirements password={password} />

      <FormMessage text={formError} />

      <Button
        title="Save New Password"
        loading={saving}
        disabled={password === '' || confirm === ''}
        onPress={onSave}
        testID="save-password"
      />
      <PrivacyNote text="Your details stay private and protected." />
    </AuthScreen>
  );
}
