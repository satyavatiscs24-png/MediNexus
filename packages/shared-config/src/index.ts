export const BRAND_TOKENS = {
  navy: '#102A43',
  primary: '#2563EB',
  emergency: '#E53935',
  hospitalCrimson: '#B91C1C',
  hospitalCrimsonDark: '#991B1B',
  hospitalSoftBg: '#FFF5F5',
  adminSidebar: '#0F172A',
  adminSurface: '#FFFFFF',
  success: '#16A36A',
  successTint: '#E9F8F1',
  warning: '#B7791F',
  warningTint: '#FFF6E0',
  emergencyTint: '#FFF0EF',
  emergencyBorder: '#F9D7D4',
  lightBlue: '#EAF3FF',
  background: '#F6F8FC',
  surface: '#FFFFFF',
  text: '#172B4D',
  textMuted: '#61738A',
  border: '#DEE6F0',
  fontFamily: 'Inter',
} as const;

export const APP_IDENTITIES = {
  'citizen-mobile': {
    name: 'LifeSaver',
    slug: 'lifesaver-user',
    scheme: 'lifesaver-user',
    defaultBundleId: 'com.lifesaver.user.dev',
  },
  'driver-mobile': {
    name: 'LifeSaver Driver',
    slug: 'lifesaver-driver',
    scheme: 'lifesaver-driver',
    defaultBundleId: 'com.lifesaver.driver.dev',
  },
  'hospital-web': {
    name: 'LifeSaver Hospital Portal',
    defaultTitle: 'LifeSaver Hospital — Staff & Bed Command',
    themeColor: '#B91C1C',
  },
  'admin-web': {
    name: 'LifeSaver Admin Control',
    defaultTitle: 'LifeSaver Admin — AI Verification & Monitoring',
    themeColor: '#0F172A',
  },
} as const;

export const OPERATIONAL_DEFAULTS = {
  requestOfferTimeoutSeconds: 45,
  staleCapacityWarningMinutes: 120,
  nearbyDriverRadiusKm: 15,
  wsReconnectDelayMs: 2500,
} as const;
