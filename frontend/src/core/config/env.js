/**
 * Configuration de l'environnement :
 * Sur Vercel (HTTPS sans WS_URL configurée) → WebSocket désactivé, Supabase Realtime utilisé.
 * En local (HTTP ou WS_URL explicite) → WebSocket Java activé.
 */
const metaEnv = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : {};
const win = typeof window !== 'undefined' ? window : { location: { protocol: 'http:', host: 'localhost', hostname: 'localhost' } };

function resolveWsUrl() {
  const defined = (typeof __WS_URL__ !== 'undefined' && __WS_URL__) ? __WS_URL__ : (metaEnv.VITE_WS_URL || '');

  // Si une URL WebSocket est explicitement configurée (variable d'env Vercel VITE_WS_URL), l'utiliser
  if (defined && defined.trim()) {
    // Mais ne pas utiliser une URL localhost sur un client distant (Vercel, autre réseau)
    const isRemoteClient = win.location.hostname && win.location.hostname !== 'localhost' && win.location.hostname !== '127.0.0.1';
    if (!isRemoteClient || !defined.includes('localhost')) {
      return defined.trim();
    }
  }

  // En local HTTP → serveur Java local
  if (win.location.protocol === 'http:') {
    const host = win.location.hostname || 'localhost';
    return `ws://${host}:8887`;
  }

  // Sur HTTPS (Vercel, déploiement cloud) sans WS_URL configurée → PAS de WebSocket Java.
  // Supabase Realtime prend le relais pour le temps réel multi-appareils.
  return '';
}

function getSupabaseKey() {
  try {
    const local = localStorage.getItem('chat_supabase_anon_key');
    if (local && local.trim()) return local.trim();
  } catch (_) {}

  const compiled = (typeof __SUPABASE_KEY__ !== 'undefined' && __SUPABASE_KEY__) ? __SUPABASE_KEY__ : (metaEnv.VITE_SUPABASE_ANON_KEY || '');
  // Ne jamais retourner une clé secrète dans le navigateur
  if (compiled && compiled.startsWith('sb_secret_')) return '';
  return compiled;
}

export const env = {
  supabaseUrl: (typeof __SUPABASE_URL__ !== 'undefined' && __SUPABASE_URL__)
    ? __SUPABASE_URL__
    : (metaEnv.VITE_SUPABASE_URL || 'https://zcfnwbaxmxrfbwdjsjde.supabase.co'),

  supabaseKey: getSupabaseKey(),

  wsUrl: resolveWsUrl()
};
