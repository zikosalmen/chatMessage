/**
 * Configuration de l'environnement — Déploiement Cloud Vercel & Supabase
 *
 * Le projet fonctionne en mode Cloud haute disponibilité :
 * - Supabase Realtime + Relais Serverless Vercel assurent la communication temps réel multi-appareils
 * - Le WebSocket est réservé si une passerelle sécurisée WSS publique est explicitement fournie
 */
const metaEnv = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : {};
const win = typeof window !== 'undefined' ? window : { location: { protocol: 'https:', host: 'cryptochat.salmen-cloud.site', hostname: 'cryptochat.salmen-cloud.site' } };

function resolveWsUrl() {
  const defined = (typeof __WS_URL__ !== 'undefined' && __WS_URL__) ? __WS_URL__ : (metaEnv.VITE_WS_URL || '');

  // 1. URL WebSocket explicitement configurée
  if (defined && defined.trim()) {
    return defined.trim();
  }

  // 2. Détection automatique du mode Local (localhost / 127.0.0.1) :
  // Le frontend se connecte directement au serveur backend Java natif (Port 8887)
  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return `ws://${host}:8887`;
    }
  }

  // 3. En production Cloud (ex: https://cryptochat.salmen-cloud.site) :
  // Supabase Realtime assure la communication temps réel multi-appareils sans socket local
  return '';
}

function getSupabaseKey() {
  try {
    const local = localStorage.getItem('chat_supabase_anon_key');
    if (local && local.trim()) return local.trim();
  } catch (_) {}

  const compiled = (typeof __SUPABASE_KEY__ !== 'undefined' && __SUPABASE_KEY__) ? __SUPABASE_KEY__ : (metaEnv.VITE_SUPABASE_ANON_KEY || '');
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
