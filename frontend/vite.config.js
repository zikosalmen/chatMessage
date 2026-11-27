import { defineConfig } from 'vite';
import fs from 'fs';
import path from 'path';

// Lire automatiquement projet/.env pour extraire les variables locales si présentes
function loadProjectEnv() {
  const envPath = path.resolve(__dirname, '../.env');
  const localEnvPath = path.resolve(__dirname, '.env');
  let envContent = '';

  if (fs.existsSync(envPath)) {
    try { envContent = fs.readFileSync(envPath, 'utf-8'); } catch (_) {}
  } else if (fs.existsSync(localEnvPath)) {
    try { envContent = fs.readFileSync(localEnvPath, 'utf-8'); } catch (_) {}
  }

  const envVars = {};
  if (envContent) {
    envContent.split('\n').forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const idx = trimmed.indexOf('=');
        if (idx !== -1) {
          const key = trimmed.substring(0, idx).trim();
          const value = trimmed.substring(idx + 1).trim();
          envVars[key] = value;
        }
      }
    });
  }

  return envVars;
}

const customEnv = loadProjectEnv();
const supabaseUrl = process.env.VITE_SUPABASE_URL || customEnv.supabase_url || customEnv.VITE_SUPABASE_URL || 'https://zcfnwbaxmxrfbwdjsjde.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || customEnv.supabase_secret_key || customEnv.VITE_SUPABASE_ANON_KEY || 'sb_secret_nhmnXfN4yCwPOg8B4U1L7g_svZE2Tms';
const wsUrl = process.env.VITE_WS_URL || customEnv.ws_url || customEnv.VITE_WS_URL || '';

export default defineConfig({
  server: {
    port: 5173,
    host: true
  },
  define: {
    '__SUPABASE_URL__': JSON.stringify(supabaseUrl),
    '__SUPABASE_KEY__': JSON.stringify(supabaseKey),
    '__WS_URL__': JSON.stringify(wsUrl)
  }
});
