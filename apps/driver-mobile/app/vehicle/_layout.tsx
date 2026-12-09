import React from 'react';
import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export default function VehicleGroupLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="checklist" />
      <Stack.Screen name="report-issue" />
    </Stack>
  );
}
