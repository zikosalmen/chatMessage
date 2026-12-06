import { createClient } from '@supabase/supabase-js';
import { env } from '../../core/config/env.js';
import { SessionCache } from '../../core/session/SessionCache.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';

let supabaseInstance = null;
let activeSessionToken = null;

export function setSupabaseSessionToken(token) {
  activeSessionToken = token && typeof token === 'string' ? token.trim() : null;
}

export function getSupabaseSessionToken() {
  if (activeSessionToken) return activeSessionToken;
  const cached = SessionCache.load();
  return cached && cached.token ? cached.token : null;
}

function fetchWithSessionToken(input, init = {}) {
  const token = getSupabaseSessionToken();
  if (!token) {
    return fetch(input, init);
  }
  const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
  if (!headers.has('x-session-token')) {
    headers.set('x-session-token', token);
  }
  return fetch(input, { ...init, headers });
}

export function getSupabaseClient() {
  if (!supabaseInstance && env.supabaseUrl && env.supabaseKey && !env.supabaseKey.startsWith('sb_secret_')) {
    try {
      supabaseInstance = createClient(env.supabaseUrl, env.supabaseKey, {
        global: {
          fetch: fetchWithSessionToken
        }
      });
      BrowserConsoleLogger.logSupabaseSync('Client Supabase initialisé avec succès', {
        endpoint: env.supabaseUrl
      });
    } catch (e) {
      console.warn('[SUPABASE] Erreur initialisation Supabase :', e.message);
    }
  }
  return supabaseInstance;
}
