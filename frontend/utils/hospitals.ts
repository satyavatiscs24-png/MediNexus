import { haversineMeters, type LatLng } from '@/utils/tracking';

export type HospitalFilter = 'all' | 'emergency' | 'icu' | 'trauma';

export interface HospitalDirectoryItem {
  id: string;
  name: string;
  address: string;
  city: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  traumaLevel: string | null;
  specialties: string[];
  isDemo: boolean;
  generalTotal: number;
  generalAvailable: number;
  emergencyTotal: number;
  emergencyAvailable: number;
  icuTotal: number;
  icuAvailable: number;
  traumaAvailable: boolean;
  traumaNotes: string | null;
  dataSource: 'manual_demo' | 'verified_integration';
  updatedAt: string | null;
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
