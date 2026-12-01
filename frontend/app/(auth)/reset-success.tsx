import React from 'react';
import { useRouter } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { SuccessScreen } from '@/components/auth/SuccessScreen';
import { colors } from '@/theme';

// Figma 10 · Password reset success
export default function ResetSuccess() {
  const router = useRouter();
  return (
    <SuccessScreen
      icon={<ShieldCheck size={48} color={colors.surface} strokeWidth={2} />}
      label="PASSWORD UPDATED"
      title="All secure. You’re ready to go."
      body="Your password has been reset. Use your new password the next time you log in to LifeSaver."
      buttonTitle="Back to Login"
      onPress={() => router.replace('/login')}
      note="Your details stay private and protected."
    />
  );
}
