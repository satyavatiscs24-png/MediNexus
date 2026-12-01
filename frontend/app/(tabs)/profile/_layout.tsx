import { Stack } from 'expo-router';

/** Profile tab stack: Profile (22) and Privacy & account (23) keep the tab bar, as in Figma. */
export default function ProfileLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }} />;
}
