import React from 'react';
import { Stack } from 'expo-router';

/** Hospital workspace. The auth gate requires the hospital_staff role; the database limits every query to the staff member's own hospital. */
export default function HospitalLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
