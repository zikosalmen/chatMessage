import { createClient } from '@supabase/supabase-js';
import { env } from '../../core/config/env.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';

let supabaseInstance = null;

export function getSupabaseClient() {
  if (!supabaseInstance && env.supabaseUrl && env.supabaseKey) {
    try {
      supabaseInstance = createClient(env.supabaseUrl, env.supabaseKey);
      BrowserConsoleLogger.logSupabaseSync('Client Supabase initialisé avec succès', {
        endpoint: env.supabaseUrl
      });
    } catch (e) {
      console.warn('[SUPABASE] Erreur initialisation Supabase :', e.message);
    }
  }
  return supabaseInstance;
}
