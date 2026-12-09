import React from 'react';
import { Stack } from 'expo-router';
import { colors } from '@/theme/tokens';

export default function TripGroupLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="accepted" />
      <Stack.Screen name="navigate-pickup" />
      <Stack.Screen name="patient-picked-up" />
      <Stack.Screen name="navigate-hospital" />
      <Stack.Screen name="arrived-hospital" />
      <Stack.Screen name="completed" />
    </Stack>
  );
}
