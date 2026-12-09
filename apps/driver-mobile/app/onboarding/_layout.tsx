import React from 'react';
import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export default function OnboardingGroupLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="apply" />
      <Stack.Screen name="verification-status" />
    </Stack>
  );
}
