import { BRAND_TOKENS } from '@lifesaver/shared-config';

/**
 * LifeSaver Driver design tokens aligned with the LifeSaver Figma system
 * (`navy #102A43`, `emergency #E53935`, `primary #2563EB`, `success #16A36A`).
 */
export const colors = {
  navy: BRAND_TOKENS.navy,
  surface: BRAND_TOKENS.surface,
  emergency: BRAND_TOKENS.emergency,
  emergencyDark: '#C62828',
  emergencyTint: BRAND_TOKENS.emergencyTint,
  emergencyBorder: BRAND_TOKENS.emergencyBorder,
  primary: BRAND_TOKENS.primary,
  lightBlue: BRAND_TOKENS.lightBlue,
  background: BRAND_TOKENS.background,
  text: BRAND_TOKENS.text,
  textMuted: BRAND_TOKENS.textMuted,
  border: BRAND_TOKENS.border,
  success: BRAND_TOKENS.success,
  successTint: BRAND_TOKENS.successTint,
  warning: BRAND_TOKENS.warning,
  warningTint: BRAND_TOKENS.warningTint,
  placeholder: '#8A9AAF',
  disabledBg: '#D9E1EC',
  disabledText: '#8A9BB0',
  simulationBg: '#FFF8EB',
  simulationBorder: '#F3D08A',
} as const;

export const fonts = {
  regular: 'Inter_400Regular',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export const fontSizes = {
  caption: 11,
  label: 12,
  body: 14,
  button: 14,
  cardTitle: 17,
  title: 22,
  appBar: 18,
  authTitle: 26,
  splashTitle: 38,
} as const;

export const radius = {
  button: 14,
  input: 14,
  card: 16,
  sheet: 22,
  pill: 999,
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;
