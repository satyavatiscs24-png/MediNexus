import { haversineMeters, type LatLng } from '@/utils/tracking';

export type HospitalFilter = 'all' | 'emergency' | 'icu' | 'trauma';

export interface HospitalDirectoryEquipment {
  id: string;
  name: string;
  category: string;
  total_qty: number;
  available_qty: number;
  status: string;
  updated_at?: string | null;
}

export interface HospitalDirectorySpecialist {
  id: string;
  doctor_name: string;
  specialization: string;
  is_present: boolean;
  availability_date?: string | null;
  attendance_source?: 'manual' | 'biometric';
  updated_at?: string | null;
}

export interface HospitalDirectoryItem {
  id: string;
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  operatingHours?: string | null;
  traumaLevel: string | null;
  specialties: string[];
  isDemo: boolean;
  generalTotal: number;
  generalAvailable: number;
  emergencyTotal: number;
  emergencyAvailable: number;
  icuTotal: number;
  icuAvailable: number;
  isolationTotal?: number;
  isolationAvailable?: number;
  pediatricTotal?: number;
  pediatricAvailable?: number;
  totalAvailableBeds?: number;
  traumaAvailable: boolean;
  traumaNotes: string | null;
  dataSource: 'manual_demo' | 'verified_integration';
  updatedAt: string | null;
  isAcceptingEmergencies?: boolean;
  isReadinessConfirmed?: boolean;
  acceptanceStatus?: 'unconfirmed' | 'accepting' | 'limited' | 'diverting';
  edAvailable?: boolean;
  doctorsAvailable?: number;
  nursesAvailable?: number;
  icuReady?: boolean;
  oxygenReady?: boolean;
  equipmentReady?: boolean;
  temporaryOverload?: boolean;
  readinessUpdatedAt?: string | null;
  equipment?: HospitalDirectoryEquipment[];
  specialists?: HospitalDirectorySpecialist[];
}

export interface HospitalWithDistance extends HospitalDirectoryItem {
  distanceMeters: number | null;
}

export const HOSPITAL_FILTERS: readonly { id: HospitalFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'emergency', label: 'ER Beds' },
  { id: 'icu', label: 'ICU Open' },
  { id: 'trauma', label: 'Trauma' },
];

export const DEFAULT_USER_ORIGIN: LatLng = { latitude: 12.9716, longitude: 77.5946 };

export const DEMO_HOSPITALS: readonly HospitalDirectoryItem[] = [
  {
    id: 'demo-city-general',
    name: 'Demo City General Hospital',
    address: '108 Residency Road, Bengaluru (Demo address, not a real facility)',
    city: 'Bengaluru',
    phone: '+918022210108',
    latitude: 12.9716,
    longitude: 77.5946,
    traumaLevel: 'Level 1 Trauma',
    specialties: ['Emergency', 'Trauma', 'Cardiology', 'ICU'],
    isDemo: true,
    generalTotal: 60,
    generalAvailable: 18,
    emergencyTotal: 20,
    emergencyAvailable: 7,
    icuTotal: 16,
    icuAvailable: 4,
    traumaAvailable: true,
    traumaNotes: 'Demo Level 1 trauma bay staffed 24x7',
    dataSource: 'manual_demo',
    updatedAt: null,
  },
  {
    id: 'demo-riverside-medical',
    name: 'Demo Riverside Medical Centre',
    address: '24 Ulsoor Lake Road, Bengaluru (Demo address, not a real facility)',
    city: 'Bengaluru',
    phone: '+918022210204',
    latitude: 12.981,
    longitude: 77.612,
    traumaLevel: 'Level 2 Emergency',
    specialties: ['Emergency', 'Neurology', 'ICU', 'Maternity'],
    isDemo: true,
    generalTotal: 45,
    generalAvailable: 14,
    emergencyTotal: 15,
    emergencyAvailable: 5,
    icuTotal: 12,
    icuAvailable: 3,
    traumaAvailable: true,
    traumaNotes: 'Demo emergency + maternity support',
    dataSource: 'manual_demo',
    updatedAt: null,
  },
  {
    id: 'demo-lakeview-trauma',
    name: 'Demo Lakeview Trauma Hospital',
    address: '72 Richmond Circle, Bengaluru (Demo address, not a real facility)',
    city: 'Bengaluru',
    phone: '+918022210309',
    latitude: 12.9565,
    longitude: 77.601,
    traumaLevel: 'Level 1 Trauma',
    specialties: ['Trauma', 'Burns', 'Orthopedics', 'ICU'],
    isDemo: true,
    generalTotal: 50,
    generalAvailable: 11,
    emergencyTotal: 18,
    emergencyAvailable: 6,
    icuTotal: 14,
    icuAvailable: 2,
    traumaAvailable: true,
    traumaNotes: 'Demo burns and orthopedic trauma unit',
    dataSource: 'manual_demo',
    updatedAt: null,
  },
  {
    id: 'demo-metro-heart',
    name: 'Demo Metro Heart Institute',
    address: '15 Cubbon Park Cross, Bengaluru (Demo address, not a real facility)',
    city: 'Bengaluru',
    phone: '+918022210412',
    latitude: 12.9768,
    longitude: 77.5912,
    traumaLevel: '24x7 Cardiac & ER',
    specialties: ['Cardiology', 'Emergency', 'ICU'],
    isDemo: true,
    generalTotal: 36,
    generalAvailable: 9,
    emergencyTotal: 12,
    emergencyAvailable: 4,
    icuTotal: 14,
    icuAvailable: 5,
    traumaAvailable: false,
    traumaNotes: 'Demo cardiac ICU unit; general trauma diverted',
    dataSource: 'manual_demo',
    updatedAt: null,
  },
];

/** Attaches straight-line distance from an origin coordinate and sorts nearest-first. */
export function rankHospitalsByDistance(
  hospitals: readonly HospitalDirectoryItem[],
  origin: LatLng | null,
): HospitalWithDistance[] {
  const mapped: HospitalWithDistance[] = hospitals.map((h) => {
    const distanceMeters =
      origin && h.latitude != null && h.longitude != null
        ? Math.round(haversineMeters(origin, { latitude: h.latitude, longitude: h.longitude }))
        : null;
    return { ...h, distanceMeters };
  });

  return mapped.sort((a, b) => {
    if (a.distanceMeters != null && b.distanceMeters != null) return a.distanceMeters - b.distanceMeters;
    if (a.distanceMeters != null) return -1;
    if (b.distanceMeters != null) return 1;
    return a.name.localeCompare(b.name);
  });
}

/** Filters hospitals by search query and active bed/capability chip. */
export function filterHospitals(
  hospitals: readonly HospitalWithDistance[],
  filter: HospitalFilter,
  query: string,
): HospitalWithDistance[] {
  const q = query.trim().toLowerCase();
  return hospitals.filter((h) => {
    if (filter === 'emergency' && h.emergencyAvailable <= 0) return false;
    if (filter === 'icu' && h.icuAvailable <= 0) return false;
    if (filter === 'trauma' && !h.traumaAvailable) return false;
    if (!q) return true;
    const haystack = [h.name, h.address, h.city ?? '', h.traumaLevel ?? '', ...h.specialties].join(' ').toLowerCase();
    return haystack.includes(q);
  });
}

/** Status badge summary derived strictly from real bed counts. */
export function hospitalAvailabilityInfo(h: HospitalDirectoryItem): {
  label: string;
  tone: 'success' | 'warning' | 'neutral';
} {
  if (h.emergencyAvailable >= 4 || h.icuAvailable >= 2) {
    return { label: `${h.emergencyAvailable} ER · ${h.icuAvailable} ICU Open`, tone: 'success' };
  }
  if (h.emergencyAvailable > 0 || h.icuAvailable > 0 || h.generalAvailable > 0) {
    return { label: `Limited (${h.emergencyAvailable} ER · ${h.icuAvailable} ICU)`, tone: 'warning' };
  }
  return { label: 'Capacity Not Entered', tone: 'neutral' };
}

export function formatDistanceMeters(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return 'Distance unknown';
  const rounded = Math.round(meters);
  if (rounded < 1000) return `${rounded} m`;
  return `${(rounded / 1000).toFixed(1)} km`;
}

export interface NearbyHospitalTierResult {
  radiusMeters: 500 | 1000 | 2000;
  radiusLabel: '500 m' | '1 km' | '2 km';
  expanded: boolean;
  hospitals: HospitalWithDistance[];
  fallbackRequired: boolean;
  message: string;
}

const CRITICAL_EQ_CATS = new Set(['oxygen', 'cardiac_monitor', 'defibrillator', 'ventilator']);

export function isHospitalSuitableForEmergency(
  h: HospitalDirectoryItem,
  emergencyType: string = 'other_medical',
): boolean {
  if (h.latitude == null || h.longitude == null) return false;
  if (h.isAcceptingEmergencies === false) return false;
  if (h.temporaryOverload === true) return false;
  if (h.edAvailable === false) return false;
  if (typeof h.doctorsAvailable === 'number' && h.doctorsAvailable < 1) return false;
  if (h.acceptanceStatus === 'diverting' || h.acceptanceStatus === 'unconfirmed') return false;

  const totalBeds = h.totalAvailableBeds ?? h.generalAvailable + h.emergencyAvailable + h.icuAvailable;
  if (emergencyType === 'heart_breathing') {
    if (h.emergencyAvailable + h.icuAvailable < 1) return false;
    if (h.oxygenReady === false || h.equipmentReady === false) return false;
    if (Array.isArray(h.equipment) && h.equipment.length > 0) {
      const hasCritEq = h.equipment.some(
        (e) => e.status === 'available' && Number(e.available_qty || 0) >= 1 && CRITICAL_EQ_CATS.has(String(e.category).toLowerCase()),
      );
      if (!hasCritEq) return false;
    }
    return true;
  }

  if (totalBeds < 1) return false;
  if ((emergencyType === 'burns_fire' || emergencyType === 'accident_injury' || emergencyType === 'pregnancy') && h.equipmentReady === false) {
    return false;
  }
  return true;
}

/**
 * Tiered nearby emergency hospital selection:
 * 1) <= 500 m
 * 2) <= 1000 m (1 km)
 * 3) <= 2000 m (2 km)
 * Never returns any hospital beyond 2 km.
 */
export function searchNearbySuitableHospitals(
  hospitals: readonly HospitalDirectoryItem[],
  origin: LatLng | null,
  emergencyType: string = 'other_medical',
): NearbyHospitalTierResult {
  if (!origin) {
    return {
      radiusMeters: 2000,
      radiusLabel: '2 km',
      expanded: false,
      hospitals: [],
      fallbackRequired: true,
      message: 'Turn on GPS coordinates to search verified hospitals within 500 m – 2 km.',
    };
  }

  const suitable = rankHospitalsByDistance(
    hospitals.filter((h) => isHospitalSuitableForEmergency(h, emergencyType)),
    origin,
  ).filter((h) => h.distanceMeters != null && h.distanceMeters <= 2000);

  const tiers: readonly { limit: 500 | 1000 | 2000; label: '500 m' | '1 km' | '2 km' }[] = [
    { limit: 500, label: '500 m' },
    { limit: 1000, label: '1 km' },
    { limit: 2000, label: '2 km' },
  ];

  for (const tier of tiers) {
    const inTier = suitable.filter((h) => (h.distanceMeters as number) <= tier.limit);
    if (inTier.length > 0) {
      return {
        radiusMeters: tier.limit,
        radiusLabel: tier.label,
        expanded: tier.limit > 500,
        hospitals: inTier,
        fallbackRequired: false,
        message: `Found ${inTier.length} suitable hospital${inTier.length === 1 ? '' : 's'} within ${tier.label}.`,
      };
    }
  }

  return {
    radiusMeters: 2000,
    radiusLabel: '2 km',
    expanded: true,
    hospitals: [],
    fallbackRequired: true,
    message: 'No suitable hospitals with confirmed emergency capacity found within 2 km.',
  };
}

