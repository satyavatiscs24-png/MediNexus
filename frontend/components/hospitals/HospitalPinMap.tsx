import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, UrlTile } from 'react-native-maps';
import { Hospital as HospitalIcon, MapPin } from 'lucide-react-native';
import { colors, fonts } from '@/theme';
import type { HospitalWithDistance } from '@/utils/hospitals';
import { fitRegion, type LatLng } from '@/utils/tracking';

interface HospitalPinMapProps {
  hospitals: readonly HospitalWithDistance[];
  origin?: LatLng | null;
  height?: number;
  onSelect?: (id: string) => void;
}

/**
 * OpenStreetMap pin view for Nearby Hospitals (screen 16) and Hospital Detail (screen 17).
 * Falls back cleanly on Web or when no hospital coordinates are available.
 */
export function HospitalPinMap({ hospitals, origin, height = 210, onSelect }: HospitalPinMapProps) {
  const withCoords = hospitals.filter(
    (h): h is HospitalWithDistance & { latitude: number; longitude: number } =>
      h.latitude != null && h.longitude != null,
  );

  if (withCoords.length === 0) {
    return (
      <View style={[styles.wrap, styles.fallback, { height }]}>
        <HospitalIcon size={28} color={colors.primary} />
        <Text style={styles.fallbackTitle}>No map coordinates yet</Text>
        <Text style={styles.fallbackSub}>Run migration 005 in Supabase to store hospital coordinates.</Text>
      </View>
    );
  }

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.wrap, styles.fallback, { height }]}>
        <HospitalIcon size={28} color={colors.primary} />
        <Text style={styles.fallbackTitle}>{withCoords.length} hospital(s) on map</Text>
        <Text style={styles.fallbackSub}>
          {withCoords[0].name} ({withCoords[0].latitude.toFixed(4)}, {withCoords[0].longitude.toFixed(4)})
        </Text>
      </View>
    );
  }

  const boundsPoints: LatLng[] = withCoords.map((h) => ({ latitude: h.latitude, longitude: h.longitude }));
  if (origin) boundsPoints.push(origin);
  const region = fitRegion(boundsPoints);

  return (
    <View style={[styles.wrap, { height }]}>
      <MapView style={StyleSheet.absoluteFill} initialRegion={region} showsCompass={false} toolbarEnabled={false}>
        <UrlTile urlTemplate="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maximumZ={19} flipY={false} zIndex={-1} />
        {origin ? (
          <Marker coordinate={origin} title="Your Reference Point" anchor={{ x: 0.5, y: 1 }}>
            <View style={[styles.pin, { backgroundColor: colors.primary }]}>
              <MapPin size={14} color={colors.surface} />
            </View>
          </Marker>
        ) : null}
        {withCoords.map((h) => (
          <Marker
            key={h.id}
            coordinate={{ latitude: h.latitude, longitude: h.longitude }}
            title={h.name}
            description={`${h.emergencyAvailable} ER · ${h.icuAvailable} ICU`}
            onCalloutPress={() => onSelect?.(h.id)}
            onPress={() => (hospitals.length > 1 ? undefined : onSelect?.(h.id))}
            anchor={{ x: 0.5, y: 1 }}
          >
            <View style={[styles.pin, { backgroundColor: h.traumaAvailable ? colors.emergency : colors.navy }]}>
              <HospitalIcon size={14} color={colors.surface} />
            </View>
          </Marker>
        ))}
      </MapView>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>OpenStreetMap · Demo Directory</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#E8EEF6',
    borderWidth: 1,
    borderColor: colors.border,
  },
  fallback: { alignItems: 'center', justifyContent: 'center', padding: 16, gap: 6 },
  fallbackTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  fallbackSub: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted, textAlign: 'center' },
  pin: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  badge: {
    position: 'absolute',
    left: 10,
    bottom: 8,
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: { fontFamily: fonts.semibold, fontSize: 10, color: colors.navy },
});
