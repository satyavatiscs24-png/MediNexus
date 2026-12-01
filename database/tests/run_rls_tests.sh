#!/usr/bin/env bash
# Runs migrations 001 + 002 and the RLS tests on a throwaway local PostgreSQL 16 (Linux, run as root).
# It uses a small stand-in for Supabase's `auth` schema (supabase_stub.sql), so it proves the policies and
# grants in the SQL, not Supabase itself. Always re-test once in your real Supabase project.
set -euo pipefail
B=/usr/lib/postgresql/16/bin; D=${PGDATA_TMP:-/tmp/lifesaver_pgdata}; HERE="$(cd "$(dirname "$0")" && pwd)"
rm -rf "$D"; mkdir -p "$D"; chown postgres "$D"; chmod a+rx "$HERE" "$HERE/.." 
su postgres -c "$B/initdb -D $D -A trust >/dev/null"
su postgres -c "$B/pg_ctl -D $D -o '-p 5544 -k /tmp' -l $D/pg.log -w start >/dev/null"
trap 'su postgres -c "$B/pg_ctl -D $D stop >/dev/null"' EXIT
P="psql -h /tmp -p 5544 -U postgres -v ON_ERROR_STOP=1 -q"
su postgres -c "$P -c 'create database t'"
for f in "$HERE/supabase_stub.sql" "$HERE/../migrations/001_users_and_roles.sql" "$HERE/../migrations/002_emergency_requests.sql" "$HERE/../migrations/003_driver_hospital_dispatch.sql"; do
  su postgres -c "$P -d t -f $f" 2>&1 | grep -v NOTICE || true
done
python3 "$HERE/rls_test.py"
su postgres -c "$P -d t -c \"truncate public.emergency_requests cascade; delete from auth.users;\"" >/dev/null
python3 "$HERE/workflow_test.py"
