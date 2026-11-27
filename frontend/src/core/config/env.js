/**
 * Configuration de l'environnement :
 * Détecte intelligemment les variables Vite, de build, ou s'adapte dynamiquement
 * au protocole et à l'hôte courants (essentiel pour les déploiements LAN, IP publique et Cloud).
 */
const metaEnv = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : {};
const win = typeof window !== 'undefined' ? window : { location: { protocol: 'http:', host: 'localhost', hostname: 'localhost' } };

function resolveWsUrl() {
  const defined = (typeof __WS_URL__ !== 'undefined' && __WS_URL__) ? __WS_URL__ : (metaEnv.VITE_WS_URL || '');
  
  // Si le client navigue depuis un appareil distant (smartphone, autre PC sur LAN ou IP publique)
  const isRemoteClient = win.location.hostname && win.location.hostname !== 'localhost' && win.location.hostname !== '127.0.0.1';
  
  // Si une URL a été configurée et qu'elle ne force pas 'localhost' sur un client distant
  if (defined && (!isRemoteClient || !defined.includes('localhost'))) {
    return defined;
  }
  
  // Détection dynamique selon le contexte réseau réel du client
  if (win.location.protocol === 'https:') {
    return `wss://${win.location.host}/ws`;
  }
  return `ws://${win.location.hostname || 'localhost'}:8887`;
}

function getSupabaseKey() {
  try {
    const local = localStorage.getItem('chat_supabase_anon_key');
    if (local && local.trim()) return local.trim();
  } catch (_) {}

  return (typeof __SUPABASE_KEY__ !== 'undefined' && __SUPABASE_KEY__)
    ? __SUPABASE_KEY__
    : (metaEnv.VITE_SUPABASE_ANON_KEY || 'sb_secret_nhmnXfN4yCwPOg8B4U1L7g_svZE2Tms');
}

export const env = {
  supabaseUrl: (typeof __SUPABASE_URL__ !== 'undefined' && __SUPABASE_URL__)
    ? __SUPABASE_URL__
    : (metaEnv.VITE_SUPABASE_URL || 'https://zcfnwbaxmxrfbwdjsjde.supabase.co'),

  supabaseKey: getSupabaseKey(),

  wsUrl: resolveWsUrl()
};
