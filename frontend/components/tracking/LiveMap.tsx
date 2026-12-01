import React, { useEffect, useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, UrlTile } from 'react-native-maps';
import { Ambulance, Crosshair, Hospital as HospitalIcon, MapPin, TrafficCone } from 'lucide-react-native';
import { colors, fonts } from '@/theme';
import { fitRegion, signalStatusInfo, type CorridorSignal, type LatLng } from '@/utils/tracking';

export interface LiveMapProps {
  pickup: LatLng;
  hospital: LatLng;
  ambulance: LatLng;
  bearingDeg: number;
  routePoints: readonly LatLng[];
  signals: readonly CorridorSignal[];
  pickupLabel?: string;
  hospitalLabel?: string;
  routeSource?: 'osrm' | 'fallback';
  height?: number;
}

/**
 * Interactive OpenStreetMap + OSRM corridor map built on react-native-maps.
 * Renders a labeled schematic fallback on Web so browser/Jest environments stay safe.
 */
export function LiveMap({
  pickup,
  hospital,
  ambulance,
  bearingDeg,
  routePoints,
  signals,
  pickupLabel = 'Pickup',
  hospitalLabel = 'Hospital',
  routeSource = 'osrm',
  height = 290,
}: LiveMapProps) {
  const mapRef = useRef<MapView | null>(null);
  const initialRegion = fitRegion([pickup, hospital, ambulance]);

  const recenter = () => {
    const region = fitRegion([pickup, hospital, ambulance]);
    mapRef.current?.animateToRegion(region, 450);
  };

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const region = fitRegion([pickup, hospital]);
    mapRef.current?.animateToRegion(region, 350);
  }, [pickup, hospital]);

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.wrap, styles.webFallback, { height }]}>
        <Ambulance size={32} color={colors.primary} />
        <Text style={styles.webTitle}>Interactive Corridor Map ({routeSource.toUpperCase()})</Text>
        <Text style={styles.webSub}>
          Pickup ({pickup.latitude.toFixed(4)}, {pickup.longitude.toFixed(4)}) → Hospital ({hospital.latitude.toFixed(4)},{' '}
          {hospital.longitude.toFixed(4)})
        </Text>
        <Text style={styles.webSub}>
          Ambulance at {ambulance.latitude.toFixed(4)}, {ambulance.longitude.toFixed(4)}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.wrap, { height }]}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        showsCompass={false}
        toolbarEnabled={false}
      >
        <UrlTile
          urlTemplate="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maximumZ={19}
          flipY={false}
          zIndex={-1}
        />

        {routePoints.length >= 2 ? (
          <Polyline
            coordinates={[...routePoints]}
            strokeColor={colors.primary}
            strokeWidth={5}
            lineCap="round"
            lineJoin="round"
          />
        ) : null}

        <Marker coordinate={pickup} title="Pickup" description={pickupLabel} anchor={{ x: 0.5, y: 1 }}>
          <View style={[styles.badgePin, { backgroundColor: colors.emergency }]}>
            <MapPin size={15} color={colors.surface} />
          </View>
        </Marker>

        <Marker coordinate={hospital} title={hospitalLabel} description="Destination hospital" anchor={{ x: 0.5, y: 1 }}>
          <View style={[styles.badgePin, { backgroundColor: colors.navy }]}>
            <HospitalIcon size={15} color={colors.surface} />
          </View>
        </Marker>

        {signals.map((sig) => {
          const info = signalStatusInfo(sig.state);
          return (
            <Marker
              key={sig.id}
              coordinate={sig.coordinate}
              title={sig.name}
              description={info.label}
              anchor={{ x: 0.5, y: 0.5 }}
            >
              <View style={[styles.signalPin, { backgroundColor: info.markerColor }]}>
                <TrafficCone size={11} color={colors.surface} />
              </View>
            </Marker>
          );
        })}

        <Marker
          coordinate={ambulance}
          title="Demo Ambulance"
          description="Simulated / reported position"
          anchor={{ x: 0.5, y: 0.5 }}
        >
          <View style={[styles.ambPin, { transform: [{ rotate: `${Math.round(bearingDeg)}deg` }] }]}>
            <Ambulance size={16} color={colors.surface} />
          </View>
        </Marker>
      </MapView>

      <View style={styles.badge}>
        <Text style={styles.badgeText}>
          {routeSource === 'osrm' ? 'OSM + OSRM Route' : 'OSM + Corridor Est.'} · Simulated Demo
        </Text>
      </View>

      <Pressable
        onPress={recenter}
        style={styles.recenter}
        accessibilityRole="button"
        accessibilityLabel="Recenter map"
        hitSlop={8}
      >
        <Crosshair size={18} color={colors.navy} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#E8EEF6',
    borderWidth: 1,
    borderColor: colors.border,
  },
  webFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 6,
  },
  webTitle: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  webSub: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted, textAlign: 'center' },
  badgePin: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  signalPin: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  ambPin: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: colors.surface,
  },
  badge: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    backgroundColor: 'rgba(255,255,255,0.94)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  badgeText: { fontFamily: fonts.semibold, fontSize: 10, color: colors.navy },
  recenter: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
