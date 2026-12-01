import React from 'react';
import { Stack } from 'expo-router';

/** Dispatcher console. The auth gate requires the dispatcher (or admin) role; the database decides who may read and assign. */
export default function DispatchLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
