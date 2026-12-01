import React from 'react';
import { Stack } from 'expo-router';

/** Driver workspace. The auth gate requires the driver role; the database also checks it on every call. */
export default function DriverLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
