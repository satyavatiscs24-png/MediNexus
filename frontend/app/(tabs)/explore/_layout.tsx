import { Stack } from 'expo-router';

/** Explore tab stack: Explore (18), Nearby hospitals (16) and Safety guide (19) keep the tab bar, as in Figma. */
export default function ExploreLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }} />;
}
