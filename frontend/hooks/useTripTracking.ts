import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchDrivingRoute, type DrivingRoute } from '@/services/routing';
import { loadTrackingContext, type TrackingContext } from '@/services/tracking';
import {
  buildFallbackRoute,
  DEMO_HOSPITAL_POINT,
  DEMO_PICKUP_POINT,
  estimateEtaMinutes,
  evaluateCorridorSignals,
  interpolateAlongRoute,
  routeLengthMeters,
  type CorridorSignal,
  type LatLng,
} from '@/utils/tracking';

const POLL_MS = 10000;
const TICK_MS = 700;

export interface TripTrackingState {
  loading: boolean;
  context: TrackingContext | null;
  route: DrivingRoute;
  ambulanceCoordinate: LatLng;
  bearingDeg: number;
  remainingMeters: number;
  etaMinutes: number;
  progress: number;
  playing: boolean;
  speedMultiplier: 1 | 2;
  preemptionEnabled: boolean;
  signals: CorridorSignal[];
  togglePlay: () => void;
  resetSimulation: () => void;
  toggleSpeed: () => void;
  togglePreemption: () => void;
  reload: () => Promise<void>;
}

/**
 * Shared live-tracking controller for Figma screens 14 (Live tracking) and 15 (Active trip).
 * Combines real Supabase trip state with OSRM corridor routing and simulated GPS/signal playback.
 */
export function useTripTracking(requestId?: string): TripTrackingState {
  const [loading, setLoading] = useState(true);
  const [context, setContext] = useState<TrackingContext | null>(null);
  const [route, setRoute] = useState<DrivingRoute>(() => {
    const pts = buildFallbackRoute(DEMO_PICKUP_POINT, DEMO_HOSPITAL_POINT);
    return { points: pts, distanceMeters: routeLengthMeters(pts), durationSeconds: 240, source: 'fallback' };
  });
  const [progress, setProgress] = useState(0.18);
  const [playing, setPlaying] = useState(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2>(1);
  const [preemptionEnabled, setPreemptionEnabled] = useState(true);

  const reload = useCallback(async () => {
    const ctx = await loadTrackingContext(requestId);
    setContext(ctx);
    if (ctx.mode === 'live_request' && ctx.driverCoordinate) {
      // Stop local simulated playback once live saved coordinates arrive from backend/Supabase
      setPlaying(false);
    }
    const fetched = await fetchDrivingRoute(ctx.pickupCoordinate, ctx.hospitalCoordinate);
    setRoute(fetched);
    setLoading(false);
  }, [requestId]);

  useEffect(() => {
    setLoading(true);
    void reload();
  }, [reload]);

  useEffect(() => {
    if (context?.mode !== 'live_request') return;
    const t = setInterval(() => {
      void loadTrackingContext(requestId).then((next) => setContext(next)).catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [context?.mode, requestId]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setProgress((prev) => {
        const next = prev + 0.025 * speedMultiplier;
        return next >= 1 ? 0 : next;
      });
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [playing, speedMultiplier]);

  const interpolated = useMemo(
    () => interpolateAlongRoute(route.points, progress),
    [route.points, progress],
  );

  // Real device GPS always overrides simulated playback; saved demo fixes take priority whenever playback is paused.
  const ambulanceCoordinate =
    context?.mode === 'live_request' && context.driverCoordinate && (context.locationSource === 'gps' || !playing)
      ? context.driverCoordinate
      : interpolated.coordinate;

  const signals = useMemo(
    () => evaluateCorridorSignals(route.points, progress, preemptionEnabled),
    [route.points, progress, preemptionEnabled],
  );

  const etaMinutes = useMemo(() => {
    if (!playing && context?.etaMinutes != null) return context.etaMinutes;
    return estimateEtaMinutes(interpolated.remainingMeters, preemptionEnabled ? 40 : 28);
  }, [playing, context?.etaMinutes, interpolated.remainingMeters, preemptionEnabled]);

  const togglePlay = useCallback(() => setPlaying((p) => !p), []);
  const resetSimulation = useCallback(() => {
    setProgress(0);
    setPlaying(true);
  }, []);
  const toggleSpeed = useCallback(() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1)), []);
  const togglePreemption = useCallback(() => setPreemptionEnabled((v) => !v), []);

  return {
    loading,
    context,
    route,
    ambulanceCoordinate,
    bearingDeg: interpolated.bearingDeg,
    remainingMeters: interpolated.remainingMeters,
    etaMinutes,
    progress,
    playing,
    speedMultiplier,
    preemptionEnabled,
    signals,
    togglePlay,
    resetSimulation,
    toggleSpeed,
    togglePreemption,
    reload,
  };
}
