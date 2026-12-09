import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DriverEmergencyStatus,
  DriverOffer,
  DriverTripSummary,
  DriverUsageSummary,
} from '@lifesaver/shared-types';
import { getDriverAlertsWsUrl } from '@/services/api';
import { driverConfig } from '@/services/config';
import {
  acceptEmergencyOffer,
  buildOfferExpiredNotice,
  computeDriverUsageSummary,
  declineEmergencyOffer,
  fetchDriverDashboardData,
  fetchDriverNotifications,
  isActiveDbTripStatus,
  mapDriverDutyError,
  markNotificationRead,
  progressActiveTrip,
  respondToEmergencyOffer,
  toggleDriverAvailability,
  transmitDriverLocation,
  type DriverNotificationRow,
} from '@/services/driverDuty';
import {
  buildDemoSimulatedFix,
  captureRealDeviceGpsFix,
  type CoordinatesFix,
} from '@/services/driverLocation';
import { supabase } from '@/services/supabase';
import { useDriverAuth } from './DriverAuthContext';

export type LocationSharingMode = 'off' | 'gps' | 'demo';

interface DriverDutyContextValue {
  isOnline: boolean;
  togglingOnline: boolean;
  syncing: boolean;
  respondingOfferId: string | null;
  advancingTrip: boolean;
  dutyError: string | null;
  locationMode: LocationSharingMode;
  locationError: string | null;
  lastFix: CoordinatesFix | null;
  offers: DriverOffer[];
  activeOffer: DriverOffer | null;
  offerSecondsLeft: number;
  activeTrip: DriverTripSummary | null;
  lastCompletedTrip: DriverTripSummary | null;
  trips: DriverTripSummary[];
  usage: DriverUsageSummary;
  notifications: DriverNotificationRow[];
  unreadNotificationsCount: number;
  clearDutyError: () => void;
  refreshDuty: () => Promise<void>;
  setDriverOnline: (online: boolean) => Promise<boolean>;
  acceptOffer: (offer: DriverOffer) => Promise<{ ok: boolean; emergencyId: string; tripId: string | null }>;
  declineOffer: (offer: DriverOffer, reason?: string) => Promise<void>;
  advanceTripStatus: (
    nextStatus: DriverEmergencyStatus,
    options?: { hospitalId?: string | null; etaMinutes?: number | null; reason?: string | null },
  ) => Promise<boolean>;
  startRealGps: () => Promise<boolean>;
  startDemoSimulation: () => Promise<boolean>;
  stopLocationSharing: () => void;
  markAllNotificationsRead: () => Promise<void>;
}

const DriverDutyContext = createContext<DriverDutyContextValue | null>(null);

const DEFAULT_USAGE: DriverUsageSummary = {
  todays_trips: 0,
  completed_trips: 0,
  cancelled_trips: 0,
  estimated_distance_km: 0,
  duty_minutes: 0,
  acceptance_rate_pct: 100,
  earnings_display: '—',
};

export function DriverDutyProvider({ children }: { children: React.ReactNode }) {
  const { user, snapshot, refreshDriverStatus } = useDriverAuth();
  const eligible = Boolean(snapshot?.isEligibleToGoOnline);
  const driver = snapshot?.driver ?? null;

  const [isOnline, setIsOnline] = useState<boolean>(Boolean(driver?.is_online));
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [respondingOfferId, setRespondingOfferId] = useState<string | null>(null);
  const [advancingTrip, setAdvancingTrip] = useState(false);
  const [dutyError, setDutyError] = useState<string | null>(null);

  const [offers, setOffers] = useState<DriverOffer[]>([]);
  const [trips, setTrips] = useState<DriverTripSummary[]>([]);
  const [usage, setUsage] = useState<DriverUsageSummary>(DEFAULT_USAGE);
  const [notifications, setNotifications] = useState<DriverNotificationRow[]>([]);
  const [lastCompletedTrip, setLastCompletedTrip] = useState<DriverTripSummary | null>(null);

  const [dismissedOpenIds, setDismissedOpenIds] = useState<Record<string, number>>({});
  const [offerSecondsLeft, setOfferSecondsLeft] = useState<number>(driverConfig.offerTimeoutSeconds);
  const activeOfferIdRef = useRef<string | null>(null);

  const [locationMode, setLocationMode] = useState<LocationSharingMode>('off');
  const [locationError, setLocationError] = useState<string | null>(null);
  const [lastFix, setLastFix] = useState<CoordinatesFix | null>(null);
  const demoStepRef = useRef(0);
  const lastCoordRef = useRef<{ latitude: number; longitude: number } | null>(null);

  useEffect(() => {
    setIsOnline(Boolean(driver?.is_online && eligible));
  }, [driver?.is_online, eligible]);

  const activeTrip = useMemo(
    () => trips.find((t) => isActiveDbTripStatus(t.trip_status)) ?? null,
    [trips],
  );

  const visibleOffers = useMemo(() => {
    const now = Date.now();
    return offers.filter((o) => {
      if (o.assignment_source === 'dispatcher') return true;
      const until = dismissedOpenIds[o.emergency_id];
      return !until || now > until;
    });
  }, [dismissedOpenIds, offers]);

  const activeOffer = useMemo(
    () => (!activeTrip && isOnline && eligible ? (visibleOffers[0] ?? null) : null),
    [activeTrip, eligible, isOnline, visibleOffers],
  );

  const refreshDuty = useCallback(async () => {
    if (!user || !eligible) {
      setOffers([]);
      setTrips([]);
      setUsage(DEFAULT_USAGE);
      if (user) {
        try {
          const notes = await fetchDriverNotifications(user.id);
          setNotifications(notes);
        } catch {
          // Ignore non-critical notifications failure while locked
        }
      } else {
        setNotifications([]);
      }
      return;
    }

    setSyncing(true);
    try {
      const [dash, notes] = await Promise.all([
        fetchDriverDashboardData(user.id, {
          latitude: lastFix?.latitude ?? driver?.latitude ?? null,
          longitude: lastFix?.longitude ?? driver?.longitude ?? null,
        }),
        fetchDriverNotifications(user.id).catch(() => [] as DriverNotificationRow[]),
      ]);
      setOffers(dash.offers);
      setTrips(dash.trips);
      setUsage(dash.usage);
      setNotifications(notes);
    } catch (err) {
      setDutyError(mapDriverDutyError(err).message);
    } finally {
      setSyncing(false);
    }
  }, [driver?.latitude, driver?.longitude, eligible, lastFix?.latitude, lastFix?.longitude, user]);

  useEffect(() => {
    if (!user) {
      setIsOnline(false);
      setOffers([]);
      setTrips([]);
      setNotifications([]);
      setLocationMode('off');
      setLastFix(null);
      setLastCompletedTrip(null);
      return;
    }
    void refreshDuty();
  }, [user, eligible, refreshDuty]);

  // Countdown timer for active incoming request modal (auto-expires offer cleanly at 0s)
  useEffect(() => {
    if (!activeOffer) {
      activeOfferIdRef.current = null;
      setOfferSecondsLeft(driverConfig.offerTimeoutSeconds);
      return;
    }
    if (activeOfferIdRef.current !== activeOffer.emergency_id) {
      activeOfferIdRef.current = activeOffer.emergency_id;
      setOfferSecondsLeft(driverConfig.offerTimeoutSeconds);
    }
    const timer = setInterval(() => {
      setOfferSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setDismissedOpenIds((old) => ({
            ...old,
            [activeOffer.emergency_id]: Date.now() + 90_000,
          }));
          if (activeOffer.trip_id && user) {
            void respondToEmergencyOffer(user.id, activeOffer, false, buildOfferExpiredNotice())
              .catch(() => {})
              .finally(() => void refreshDuty());
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [activeOffer, refreshDuty, user]);

  // Real-time listeners: FastAPI WebSocket + Supabase Realtime + Polling safety net
  useEffect(() => {
    if (!user || !eligible) return;

    let ws: WebSocket | null = null;
    const wsUrl = getDriverAlertsWsUrl(user.id);
    if (wsUrl && typeof WebSocket !== 'undefined') {
      try {
        ws = new WebSocket(wsUrl);
        ws.onmessage = () => {
          void refreshDuty();
        };
        ws.onerror = () => {};
      } catch {
        ws = null;
      }
    }

    const sbChannel = supabase
      ? supabase
          .channel(`driver-duty-${user.id}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'trips', filter: `driver_id=eq.${user.id}` }, () => {
            void refreshDuty();
          })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'emergency_requests' }, () => {
            if (isOnline) void refreshDuty();
          })
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, () => {
            void refreshDuty();
          })
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'drivers', filter: `user_id=eq.${user.id}` }, () => {
            void refreshDriverStatus();
            void refreshDuty();
          })
          .subscribe()
      : null;

    const pollMs = isOnline || activeTrip ? 6000 : 18000;
    const poll = setInterval(() => {
      void refreshDuty();
    }, pollMs);

    return () => {
      clearInterval(poll);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
      if (sbChannel && supabase) {
        void supabase.removeChannel(sbChannel);
      }
    };
  }, [activeTrip, eligible, isOnline, refreshDriverStatus, refreshDuty, user]);

  const sendLocationOnce = useCallback(
    async (mode: 'gps' | 'demo'): Promise<boolean> => {
      try {
        let fix: CoordinatesFix;
        if (mode === 'gps') {
          fix = await captureRealDeviceGpsFix();
        } else {
          demoStepRef.current += 1;
          const target =
            activeTrip?.latitude != null && activeTrip?.longitude != null
              ? { latitude: activeTrip.latitude, longitude: activeTrip.longitude }
              : null;
          fix = buildDemoSimulatedFix(demoStepRef.current, lastCoordRef.current, target);
        }
        lastCoordRef.current = { latitude: fix.latitude, longitude: fix.longitude };
        setLastFix(fix);
        setLocationError(null);

        await transmitDriverLocation({
          userId: user?.id,
          emergencyId: activeTrip?.request_id ?? null,
          tripId: activeTrip?.trip_id ?? null,
          latitude: fix.latitude,
          longitude: fix.longitude,
          source: fix.source,
          heading: fix.heading,
          speedKmh: fix.speedKmh,
        });
        return true;
      } catch (err) {
        setLocationError(err instanceof Error ? err.message : 'Unable to send location fix.');
        return false;
      }
    },
    [activeTrip?.latitude, activeTrip?.longitude, activeTrip?.request_id, activeTrip?.trip_id],
  );

  // Active periodic location streamer (either real GPS or explicitly labelled Demo simulation)
  useEffect(() => {
    if (locationMode === 'off' || !eligible || (!isOnline && !activeTrip)) return;
    const id = setInterval(() => {
      void sendLocationOnce(locationMode);
    }, 8000);
    return () => clearInterval(id);
  }, [activeTrip, eligible, isOnline, locationMode, sendLocationOnce]);

  const setDriverOnline = useCallback(
    async (online: boolean): Promise<boolean> => {
      if (!user) return false;
      setDutyError(null);
      setTogglingOnline(true);
      try {
        if (online) {
          await refreshDriverStatus();
        }
        let coords: { latitude: number; longitude: number; source: 'gps' | 'demo' } | null =
          lastFix ? { latitude: lastFix.latitude, longitude: lastFix.longitude, source: lastFix.source } : null;
        if (online && (!coords || coords.source !== 'gps')) {
          try {
            const realFix = await captureRealDeviceGpsFix();
            coords = { latitude: realFix.latitude, longitude: realFix.longitude, source: 'gps' };
            lastCoordRef.current = { latitude: realFix.latitude, longitude: realFix.longitude };
            setLastFix(realFix);
            setLocationMode('gps');
          } catch (locErr) {
            // Do NOT silently fall back to fake GPS; surface location warning cleanly and let driver toggle online
            setLocationError(locErr instanceof Error ? locErr.message : null);
          }
        }
        const updated = await toggleDriverAvailability(user.id, online, coords);
        setIsOnline(Boolean(updated?.is_online ?? online));
        if (!online) {
          setLocationMode('off');
        }
        await refreshDriverStatus();
        await refreshDuty();
        return true;
      } catch (err) {
        setDutyError(mapDriverDutyError(err).message);
        await refreshDriverStatus();
        return false;
      } finally {
        setTogglingOnline(false);
      }
    },
    [lastFix, refreshDriverStatus, refreshDuty, user],
  );

  const acceptOffer = useCallback(
    async (offer: DriverOffer) => {
      if (!user) return { ok: false, emergencyId: offer.emergency_id, tripId: null };
      setDutyError(null);
      setRespondingOfferId(offer.emergency_id);
      try {
        const res = await acceptEmergencyOffer(user.id, offer);
        await refreshDuty();
        return { ok: res.claimed, emergencyId: res.emergencyId, tripId: res.tripId };
      } catch (err) {
        const mapped = mapDriverDutyError(err);
        setDutyError(mapped.message);
        await refreshDuty();
        return { ok: false, emergencyId: offer.emergency_id, tripId: null };
      } finally {
        setRespondingOfferId(null);
      }
    },
    [refreshDuty, user],
  );

  const declineOffer = useCallback(
    async (offer: DriverOffer, reason?: string) => {
      if (!user) return;
      setRespondingOfferId(offer.emergency_id);
      setDismissedOpenIds((old) => ({
        ...old,
        [offer.emergency_id]: Date.now() + 120_000,
      }));
      try {
        await declineEmergencyOffer(user.id, offer, reason);
      } catch (err) {
        setDutyError(mapDriverDutyError(err).message);
      } finally {
        setRespondingOfferId(null);
        await refreshDuty();
      }
    },
    [refreshDuty, user],
  );

  const advanceTripStatus = useCallback(
    async (
      nextStatus: DriverEmergencyStatus,
      options?: { hospitalId?: string | null; etaMinutes?: number | null; reason?: string | null },
    ): Promise<boolean> => {
      if (!user || !activeTrip) return false;
      setDutyError(null);
      setAdvancingTrip(true);
      try {
        await progressActiveTrip({
          userId: user.id,
          tripId: activeTrip.trip_id,
          emergencyId: activeTrip.request_id,
          expectedDbStatus: activeTrip.trip_status,
          nextDriverStatus: nextStatus,
          hospitalId: options?.hospitalId,
          etaMinutes: options?.etaMinutes,
          reason: options?.reason,
        });
        if (nextStatus === 'COMPLETED' || nextStatus === 'HANDOFF_COMPLETED') {
          setLastCompletedTrip({
            ...activeTrip,
            trip_status: 'completed',
            driver_status: 'COMPLETED',
            completed_at: new Date().toISOString(),
          });
          setLocationMode('off');
        }
        await refreshDuty();
        return true;
      } catch (err) {
        setDutyError(mapDriverDutyError(err).message);
        await refreshDuty();
        return false;
      } finally {
        setAdvancingTrip(false);
      }
    },
    [activeTrip, refreshDuty, user],
  );

  const startRealGps = useCallback(async (): Promise<boolean> => {
    const ok = await sendLocationOnce('gps');
    if (ok) setLocationMode('gps');
    return ok;
  }, [sendLocationOnce]);

  const startDemoSimulation = useCallback(async (): Promise<boolean> => {
    const ok = await sendLocationOnce('demo');
    if (ok) setLocationMode('demo');
    return ok;
  }, [sendLocationOnce]);

  const stopLocationSharing = useCallback(() => {
    setLocationMode('off');
    setLocationError(null);
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    const unread = notifications.filter((n) => !n.read_at);
    await Promise.all(unread.map((n) => markNotificationRead(n.id).catch(() => {})));
    await refreshDuty();
  }, [notifications, refreshDuty]);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read_at).length,
    [notifications],
  );

  return (
    <DriverDutyContext.Provider
      value={{
        isOnline,
        togglingOnline,
        syncing,
        respondingOfferId,
        advancingTrip,
        dutyError,
        locationMode,
        locationError,
        lastFix,
        offers: visibleOffers,
        activeOffer,
        offerSecondsLeft,
        activeTrip,
        lastCompletedTrip,
        trips,
        usage: trips.length ? computeDriverUsageSummary(trips) : usage,
        notifications,
        unreadNotificationsCount,
        clearDutyError: () => setDutyError(null),
        refreshDuty,
        setDriverOnline,
        acceptOffer,
        declineOffer,
        advanceTripStatus,
        startRealGps,
        startDemoSimulation,
        stopLocationSharing,
        markAllNotificationsRead,
      }}
    >
      {children}
    </DriverDutyContext.Provider>
  );
}

export function useDriverDuty(): DriverDutyContextValue {
  const ctx = useContext(DriverDutyContext);
  if (!ctx) {
    throw new Error('useDriverDuty must be used inside DriverDutyProvider');
  }
  return ctx;
}
