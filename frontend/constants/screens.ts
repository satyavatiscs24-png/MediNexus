/**
 * Registry of the 25 Figma screens, in design order.
 * `file` is relative to `frontend/app/` and is checked by a unit test.
 * `route` is a navigable path (dynamic segments filled with a sample id).
 */
export type ScreenStatus = 'placeholder' | 'implemented';

export interface ScreenSpec {
  number: number;
  /** Frame name in Figma (file dcpn29vOPhwrCtFMJC4Eki). */
  name: string;
  figmaNodeId: string;
  file: string;
  route: string;
  group: 'Auth' | 'Home' | 'Emergency' | 'Tracking' | 'Hospitals' | 'Explore' | 'Requests' | 'Alerts' | 'Profile';
  /** Whether the 5-tab bar is visible on this screen in Figma. */
  tabBar: boolean;
  /** Phase in which the real UI is built. */
  phase: number;
  status: ScreenStatus;
  /** Frame size in Figma. */
  size: string;
  note?: string;
}

const S = '393×852';

export const SCREENS: readonly ScreenSpec[] = [
  { number: 1, name: 'Splash', figmaNodeId: '2:49859', file: 'index.tsx', route: '/', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 2, name: 'Welcome', figmaNodeId: '2:49883', file: '(auth)/welcome.tsx', route: '/welcome', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 3, name: 'Sign up', figmaNodeId: '2:49919', file: '(auth)/signup.tsx', route: '/signup', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 4, name: 'Verify mobile number', figmaNodeId: '2:49974', file: '(auth)/verify-mobile.tsx', route: '/verify-mobile', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 5, name: 'Account verified', figmaNodeId: '2:50022', file: '(auth)/verified.tsx', route: '/verified', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 6, name: 'Login', figmaNodeId: '2:50050', file: '(auth)/login.tsx', route: '/login', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 7, name: 'Forgot password', figmaNodeId: '2:50096', file: '(auth)/forgot-password.tsx', route: '/forgot-password', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 8, name: 'Reset verification code', figmaNodeId: '2:50133', file: '(auth)/reset-verify.tsx', route: '/reset-verify', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 9, name: 'New password', figmaNodeId: '2:50177', file: '(auth)/new-password.tsx', route: '/new-password', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 10, name: 'Password reset success', figmaNodeId: '2:50226', file: '(auth)/reset-success.tsx', route: '/reset-success', group: 'Auth', tabBar: false, phase: 3, status: 'implemented', size: S },
  { number: 11, name: 'Home dashboard', figmaNodeId: '2:50254', file: '(tabs)/home.tsx', route: '/home', group: 'Home', tabBar: true, phase: 4, status: 'implemented', size: S },
  { number: 12, name: 'Request ambulance', figmaNodeId: '2:50353', file: 'emergency/request.tsx', route: '/emergency/request', group: 'Emergency', tabBar: false, phase: 5, status: 'implemented', size: S },
  { number: 13, name: 'Ambulance assignment', figmaNodeId: '2:50410', file: 'emergency/submitted.tsx', route: '/emergency/submitted', group: 'Emergency', tabBar: false, phase: 5, status: 'implemented', size: S, note: 'Shows "Request submitted / Connecting you to available care".' },
  { number: 14, name: 'Live ambulance tracking', figmaNodeId: '2:50452', file: 'tracking/live.tsx', route: '/tracking/live', group: 'Tracking', tabBar: false, phase: 8, status: 'implemented', size: S },
  { number: 15, name: 'Active trip', figmaNodeId: '2:50507', file: 'tracking/active-trip.tsx', route: '/tracking/active-trip', group: 'Tracking', tabBar: false, phase: 8, status: 'implemented', size: S },
  { number: 16, name: 'Nearby hospitals', figmaNodeId: '2:50580', file: '(tabs)/explore/hospitals.tsx', route: '/explore/hospitals', group: 'Hospitals', tabBar: true, phase: 9, status: 'implemented', size: S, note: 'Tab bar shows Explore as active in Figma.' },
  { number: 17, name: 'Hospital detail', figmaNodeId: '2:50664', file: 'hospitals/[id].tsx', route: '/hospitals/riverside-medical-center', group: 'Hospitals', tabBar: false, phase: 9, status: 'implemented', size: S },
  { number: 18, name: 'Explore', figmaNodeId: '2:50711', file: '(tabs)/explore/index.tsx', route: '/explore', group: 'Explore', tabBar: true, phase: 4, status: 'implemented', size: S },
  { number: 19, name: 'Emergency safety guide', figmaNodeId: '2:50800', file: '(tabs)/explore/safety-guide.tsx', route: '/explore/safety-guide', group: 'Explore', tabBar: true, phase: 4, status: 'implemented', size: S },
  { number: 20, name: 'My requests', figmaNodeId: '2:50848', file: '(tabs)/requests.tsx', route: '/requests', group: 'Requests', tabBar: true, phase: 5, status: 'implemented', size: S },
  { number: 21, name: 'Notifications', figmaNodeId: '2:50921', file: '(tabs)/notifications.tsx', route: '/notifications', group: 'Alerts', tabBar: true, phase: 7, status: 'implemented', size: S },
  { number: 22, name: 'Profile', figmaNodeId: '2:51009', file: '(tabs)/profile/index.tsx', route: '/profile', group: 'Profile', tabBar: true, phase: 4, status: 'implemented', size: S },
  { number: 23, name: 'Privacy & account', figmaNodeId: '2:51090', file: '(tabs)/profile/privacy.tsx', route: '/profile/privacy', group: 'Profile', tabBar: true, phase: 11, status: 'implemented', size: S },
  { number: 24, name: 'Home · Compact', figmaNodeId: '2:51160', file: '(tabs)/home.tsx', route: '/home', group: 'Home', tabBar: true, phase: 4, status: 'implemented', size: '360×800', note: 'Layout variant of screen 11, handled by responsive layout (not a separate route).' },
  { number: 25, name: 'Home · Large', figmaNodeId: '2:51259', file: '(tabs)/home.tsx', route: '/home', group: 'Home', tabBar: true, phase: 4, status: 'implemented', size: '412×915', note: 'Layout variant of screen 11, handled by responsive layout (not a separate route).' },
] as const;

export const getScreen = (number: number): ScreenSpec => {
  const found = SCREENS.find((s) => s.number === number);
  if (!found) throw new Error(`Unknown screen number: ${number}`);
  return found;
};
