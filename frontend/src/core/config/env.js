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

  // N'utiliser une URL WebSocket que si elle est explicitement sécurisée WSS (ex: wss://mondomaine.com)
  if (defined && defined.trim().startsWith('wss://')) {
    return defined.trim();
  }

  // Sur Vercel (Production Cloud) : WebSocket local désactivé, Supabase Realtime assure 100% du temps réel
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
