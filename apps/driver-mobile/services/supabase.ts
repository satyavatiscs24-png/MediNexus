import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { driverConfig, isSupabaseConfigured } from './config';

/**
 * Shared Supabase client using ONLY the public anon key and AsyncStorage session persistence.
 * Service-role keys are NEVER placed in mobile code.
 */
export const supabase: SupabaseClient | null = isSupabaseConfigured()
  ? createClient(driverConfig.supabaseUrl, driverConfig.supabaseAnonKey, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;
