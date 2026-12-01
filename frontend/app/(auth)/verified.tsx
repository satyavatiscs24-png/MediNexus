import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check } from 'lucide-react-native';
import { SuccessScreen } from '@/components/auth/SuccessScreen';
import { colors } from '@/theme';

// Figma 05 · Account verified
export default function Verified() {
  const router = useRouter();
  const { via = 'email' } = useLocalSearchParams<{ via?: string }>();
  const what = via === 'sms' ? 'mobile number is' : 'email address is';

  return (
    <SuccessScreen
      icon={<Check size={48} color={colors.surface} strokeWidth={2.5} />}
      label="YOU’RE ALL SET"
      title="A safer tomorrow starts here."
      body={`Your ${what} verified and your LifeSaver account is ready. Log in to add your emergency essentials.`}
      buttonTitle="Continue to Login"
      onPress={() => router.replace('/login')}
      note="Your details stay private and protected."
    />
  );
}
