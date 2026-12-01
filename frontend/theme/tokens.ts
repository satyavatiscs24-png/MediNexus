/**
 * LifeSaver design tokens.
 *
 * Source of truth: the LifeSaver Figma file (copy `dcpn29vOPhwrCtFMJC4Eki`).
 * Every value is tagged:
 *   [FIGMA]     read directly from Figma variables or node styles
 *   [ESTIMATED] read by eye from screenshots; calibrate against Figma per screen
 *               in the phase that builds that screen.
 */

export const colors = {
  // [FIGMA] named variables "LifeSaver / ..."
  navy: '#102A43',
  surface: '#FFFFFF',
  emergency: '#E53935',
  text: '#172B4D',
  primary: '#2563EB',
  lightBlue: '#EAF3FF',
  background: '#F6F8FC',

  // [FIGMA] from the Emergency SOS card (node 2:51281)
  emergencyTint: '#FFF0EF',
  emergencyBorder: '#F9D7D4',
  textMuted: '#61738A',

  // [FIGMA] read from the auth screens (01-10)
  success: '#16A36A',
  successTint: '#E9F8F1',
  border: '#DEE6F0',
  placeholder: '#8A9AAF',
  splashSubtitle: '#E3EEFF',
  splashCaption: '#BFD8FF',
  splashMid: '#174B9A',
  welcomeGradientEnd: '#CFE4FF',

  // [ESTIMATED] from screenshots
  warning: '#B7791F',
  warningTint: '#FFF6E0',
  disabledBg: '#D9E1EC',
  disabledText: '#8A9BB0',
} as const;

/** Inter is the Figma typeface. Font names match @expo-google-fonts/inter. */
export const fonts = {
  regular: 'Inter_400Regular',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export const fontSizes = {
  caption: 11, // [FIGMA] SOS hint text
  label: 12, // [FIGMA] input label
  body: 14, // [FIGMA] input text, button text
  button: 14, // [FIGMA]
  cardTitle: 17, // [FIGMA] SOS card heading
  otpDigit: 23, // [FIGMA]
  title: 22, // [ESTIMATED] screen headings
  appBar: 18, // [FIGMA] auth app bar title
  authTitle: 28, // [FIGMA] auth screen heading
  welcomeTitle: 30, // [FIGMA]
  splashTitle: 42, // [FIGMA]
} as const;

export const radius = {
  button: 14, // [FIGMA]
  input: 14, // [FIGMA]
  otpBox: 12, // [FIGMA]
  sosCard: 20, // [FIGMA]
  card: 16, // [ESTIMATED]
  pill: 999,
} as const;

export const sizes = {
  buttonHeight: 52, // [FIGMA]
  inputHeight: 50, // [FIGMA]
  inputBorder: 1.5, // [FIGMA]
  inputPaddingX: 14, // [FIGMA]
  inputGap: 10, // [FIGMA]
  inputIcon: 18, // [FIGMA]
  otpBoxHeight: 58, // [FIGMA]
  otpGap: 8, // [FIGMA]
  searchHeight: 48, // [FIGMA]
  tabBarHeight: 72, // [FIGMA] excludes the device's bottom safe area
  screenPadding: 20, // [FIGMA]
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

/**
 * Figma artboard sizes. The 32px status bar and 24px gesture bar in the artboards
 * are device chrome: the app uses real safe-area insets instead of drawing them.
 */
export const artboards = {
  standard: { width: 393, height: 852 },
  compact: { width: 360, height: 800 },
  large: { width: 412, height: 915 },
} as const;
