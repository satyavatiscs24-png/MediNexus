import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronRight, LocateFixed, Map as MapIcon, MapPin, Search, SearchX, ShieldAlert, X } from 'lucide-react-native';
import { EmptyState, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { HospitalPinMap } from '@/components/hospitals/HospitalPinMap';
import { listHospitalDirectory, subscribeToHospitalDirectoryUpdates } from '@/services/hospital';
import { getDriverFix } from '@/services/location';
import { colors, fonts, radius, sizes } from '@/theme';
import {
  DEFAULT_USER_ORIGIN,
  filterHospitals,
  HOSPITAL_FILTERS,
  hospitalAvailabilityInfo,
  rankHospitalsByDistance,
  type HospitalDirectoryItem,
  type HospitalFilter,
} from '@/utils/hospitals';
import { formatDistance, type LatLng } from '@/utils/tracking';

/**
 * Figma 16 · Nearby hospitals (Phase 9).
 * Reads real hospitals + capacity from Supabase (with demo directory fallback if table is empty),
 * ranks nearest-first from user GPS or default city point, and supports search, bed filters, and map toggle.
 */
export default function NearbyHospitals() {
  const router = useRouter();
  const [items, setItems] = useState<HospitalDirectoryItem[]>([]);
  const [source, setSource] = useState<'supabase' | 'demo_fallback'>('supabase');
  const [loading, setLoading] = useState(true);
  const [origin, setOrigin] = useState<LatLng>(DEFAULT_USER_ORIGIN);
  const [usingGps, setUsingGps] = useState(false);
  const [locating, setLocating] = useState(false);
  const [showMap, setShowMap] = useState(true);
  const [filter, setFilter] = useState<HospitalFilter>('all');
  const [query, setQuery] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const res = await listHospitalDirectory();
    setItems(res.items);
    setSource(res.source);
    if (!silent) setLoading(false);
  }, []);

  useEffect(() => {
    void load(false);
    const unsub = subscribeToHospitalDirectoryUpdates(() => {
      void load(true);
    });
    const poll = setInterval(() => void load(true), 15000);
    return () => {
      unsub();
      clearInterval(poll);
    };
  }, [load]);

  const locateDevice = async () => {
    if (locating) return;
    setLocating(true);
    try {
      const fix = await getDriverFix();
      setOrigin({ latitude: fix.latitude, longitude: fix.longitude });
      setUsingGps(true);
    } catch {
      setUsingGps(false);
    } finally {
      setLocating(false);
    }
  };

  const ranked = useMemo(() => rankHospitalsByDistance(items, origin), [items, origin]);
  const filtered = useMemo(() => filterHospitals(ranked, filter, query), [ranked, filter, query]);

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar
          title="Nearby Hospitals"
          backFallback="/explore"
          right={
            <Pressable
              onPress={() => setShowMap((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={showMap ? 'Hide map' : 'Show map'}
              hitSlop={8}
              style={styles.mapToggle}
            >
              <MapIcon size={16} color={colors.primary} />
              <Text style={styles.mapToggleText}>{showMap ? 'Hide Map' : 'Map'}</Text>
            </Pressable>
          }
        />

        <View style={styles.body}>
          <View style={styles.sourceRow}>
            <StatusPill
              label={source === 'supabase' ? 'SYNCED WITH SUPABASE' : 'DEMO DIRECTORY PREVIEW'}
              tone={source === 'supabase' ? 'success' : 'warning'}
            />
            <Pressable onPress={() => void locateDevice()} style={styles.gpsBtn} accessibilityRole="button">
              <LocateFixed size={14} color={colors.primary} />
              <Text style={styles.gpsText}>{locating ? 'Locating…' : usingGps ? 'Using Phone GPS' : 'Use My GPS'}</Text>
            </Pressable>
          </View>

          <View style={styles.search}>
            <Search size={18} color={colors.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search hospitals, trauma, cardiology…"
              placeholderTextColor={colors.textMuted}
              returnKeyType="search"
              autoCorrect={false}
              style={styles.searchInput}
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
                <X size={18} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {HOSPITAL_FILTERS.map((f) => {
              const active = f.id === filter;
              return (
                <Pressable
                  key={f.id}
                  onPress={() => setFilter(f.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.muted}>Loading hospitals & bed counts…</Text>
            </View>
          ) : (
            <>
              {showMap && filtered.length > 0 ? (
                <HospitalPinMap
                  hospitals={filtered}
                  origin={origin}
                  height={195}
                  onSelect={(id) => router.push({ pathname: '/hospitals/[id]', params: { id } })}
                />
              ) : null}

              {filtered.length === 0 ? (
                <EmptyState
                  icon={<SearchX size={36} color={colors.textMuted} />}
                  title="No matching hospitals"
                  message="Try clearing your search or choosing the All filter."
                  actionLabel="Reset filters"
                  onAction={() => {
                    setFilter('all');
                    setQuery('');
                  }}
                />
              ) : (
                <View style={styles.list}>
                  {filtered.map((h) => {
                    const avail = hospitalAvailabilityInfo(h);
                    return (
                      <Pressable
                        key={h.id}
                        onPress={() => router.push({ pathname: '/hospitals/[id]', params: { id: h.id } })}
                        accessibilityRole="button"
                        accessibilityLabel={`Open details for ${h.name}`}
                        style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
                      >
                        <View style={styles.cardTop}>
                          <Text style={styles.name}>{h.name}</Text>
                          <ChevronRight size={18} color={colors.textMuted} />
                        </View>

                        <View style={styles.metaRow}>
                          <StatusPill label={avail.label} tone={avail.tone} />
                          {h.distanceMeters != null ? (
                            <Text style={styles.dist}>{formatDistance(h.distanceMeters)} away</Text>
                          ) : null}
                        </View>

                        <View style={styles.addrRow}>
                          <MapPin size={13} color={colors.textMuted} />
                          <Text style={styles.addr} numberOfLines={2}>
                            {h.address}
                          </Text>
                        </View>

                        <View style={styles.tags}>
                          <View style={styles.tag}>
                            <Text style={styles.tagText}>
                              {h.isAcceptingEmergencies
                                ? 'Accepting Emergencies'
                                : h.isReadinessConfirmed
                                  ? (h.acceptanceStatus ?? 'unconfirmed').toUpperCase()
                                  : 'Readiness Unconfirmed'}
                            </Text>
                          </View>
                          {h.equipment && h.equipment.length > 0 ? (
                            <View style={styles.tag}>
                              <Text style={styles.tagText}>
                                {h.equipment.filter((e) => e.available_qty > 0).length} Equip Ready
                              </Text>
                            </View>
                          ) : null}
                          {h.specialists && h.specialists.length > 0 ? (
                            <View style={styles.tag}>
                              <Text style={styles.tagText}>
                                {h.specialists.filter((s) => s.is_present).length} Specialists Present
                              </Text>
                            </View>
                          ) : null}
                          {h.traumaLevel ? (
                            <View style={styles.tag}>
                              <Text style={styles.tagText}>{h.traumaLevel}</Text>
                            </View>
                          ) : null}
                          {h.specialties.slice(0, 3).map((s) => (
                            <View key={s} style={styles.tag}>
                              <Text style={styles.tagText}>{s}</Text>
                            </View>
                          ))}
                        </View>
                        <Text style={styles.muted}>
                          {h.updatedAt
                            ? `Last updated: ${new Date(h.updatedAt).toLocaleString()}`
                            : 'Last updated: Not updated yet'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </>
          )}

          <View style={styles.notice}>
            <ShieldAlert size={15} color={colors.warning} />
            <Text style={styles.noticeText}>
              {source === 'demo_fallback'
                ? 'Showing local demo directory because public.hospitals is empty or unauthenticated. Run migration 005 in Supabase to sync real directory rows.'
                : 'Demonstration hospital records & manually entered bed counts (`manual_demo`). Not live hospital capacity.'}
            </Text>
          </View>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 28, gap: 12 },
  mapToggle: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  mapToggleText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
  sourceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  gpsBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4, paddingHorizontal: 8 },
  gpsText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
  search: {
    height: sizes.searchHeight,
    backgroundColor: colors.surface,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.text },
  chips: { gap: 8 },
  chip: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  chipTextActive: { color: colors.surface },
  center: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  muted: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  list: { gap: 12 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  dist: { fontFamily: fonts.bold, fontSize: 12, color: colors.primary },
  addrRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  addr: { flex: 1, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.textMuted },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  tag: { backgroundColor: colors.lightBlue, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill },
  tagText: { fontFamily: fonts.semibold, fontSize: 10, color: colors.primary },
  notice: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    backgroundColor: colors.warningTint,
    borderRadius: radius.card,
    padding: 12,
  },
  noticeText: { flex: 1, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.warning },
});
