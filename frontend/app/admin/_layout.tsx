import React from 'react';
import { Stack } from 'expo-router';

/** Admin workspace. Access is checked by the auth gate (admin role) and, for every action, by the database. */
export default function AdminLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
