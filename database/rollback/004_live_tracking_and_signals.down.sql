-- Rollback for migration 004_live_tracking_and_signals.sql
drop function if exists public.get_trip_tracking_context(uuid);
drop function if exists public.log_signal_priority(uuid, uuid, text);
drop function if exists public.record_trip_location(uuid, double precision, double precision, text, double precision, double precision);
drop table if exists public.traffic_priority_events;
drop table if exists public.traffic_signals;
drop table if exists public.ambulance_locations;
drop function if exists public.ls_can_view_trip(uuid);
