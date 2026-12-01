import { supabase } from './supabase';
import { OpsError, OPS_MESSAGES, mapOpsError } from './opsErrors';

/** Shared helpers for the driver / hospital / dispatcher services. */
export function db() {
  if (!supabase) throw new OpsError('not_configured', OPS_MESSAGES.not_configured);
  return supabase;
}

/** Calls a database function (RPC) and maps any failure to an OpsError. */
export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  try {
    const { data, error } = await db().rpc(fn, args);
    if (error) throw error;
    return data as T;
  } catch (e) {
    throw mapOpsError(e);
  }
}

/** Runs a query builder promise and maps failures. */
export async function run<T>(q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
  try {
    const { data, error } = await q;
    if (error) throw error;
    return data;
  } catch (e) {
    throw mapOpsError(e);
  }
}
