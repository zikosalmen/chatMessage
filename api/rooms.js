/**
 * CryptoChat — Vercel Serverless Cloud Relay : Salons utilisateur
 * =================================================================
 * Gère l'association entre utilisateurs et salons dans le cloud.
 */

if (!globalThis._cryptoChatUserRooms) {
  globalThis._cryptoChatUserRooms = new Map(); // username -> Set of roomCodes
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://zcfnwbaxmxrfbwdjsjde.supabase.co';
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || process.env.supabase_secret_key || 'sb_secret_nhmnXfN4yCwPOg8B4U1L7g_svZE2Tms';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // --- GET : Lister les salons d'un utilisateur ---
  if (req.method === 'GET') {
    const username = (req.query.username || req.query.user || '').trim().toLowerCase();
    if (!username) {
      return res.status(200).json([]);
    }

    const memorySet = globalThis._cryptoChatUserRooms.get(username) || new Set();

    // Essayer de lire depuis Supabase
    try {
      const response = await fetch(
        `${SUPABASE_URL}/rest/v1/user_rooms?username=eq.${encodeURIComponent(username)}&select=room_code`,
        {
          headers: {
            'apikey': SUPABASE_SECRET,
            'Authorization': `Bearer ${SUPABASE_SECRET}`
          }
        }
      );
      if (response.ok) {
        const rows = await response.json();
        rows.forEach(r => {
          if (r.room_code) memorySet.add(r.room_code.trim().toUpperCase());
        });
      }
    } catch (_) {}

    return res.status(200).json(Array.from(memorySet));
  }

  // --- POST : Associer un utilisateur à un salon ---
  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) {}
      }
      if (!body) return res.status(400).json({ error: 'Corps vide' });

      const username = (body.username || '').trim().toLowerCase();
      const roomCode = (body.roomCode || body.room_code || '').trim().toUpperCase();
      const userId = body.userId || body.user_id || `usr_${username}`;

      if (!username || !roomCode) {
        return res.status(400).json({ error: 'Username et roomCode requis' });
      }

      // Enregistrer en mémoire
      if (!globalThis._cryptoChatUserRooms.has(username)) {
        globalThis._cryptoChatUserRooms.set(username, new Set());
      }
      globalThis._cryptoChatUserRooms.get(username).add(roomCode);

      // Enregistrer dans Supabase si possible
      try {
        await fetch(`${SUPABASE_URL}/rest/v1/user_rooms`, {
          method: 'POST',
          headers: {
            'apikey': SUPABASE_SECRET,
            'Authorization': `Bearer ${SUPABASE_SECRET}`,
            'Content-Type': 'application/json',
            'Prefer': 'resolution=merge-duplicates'
          },
          body: JSON.stringify({
            username,
            user_id: userId,
            room_code: roomCode
          })
        });
      } catch (_) {}

      return res.status(200).json({ success: true, username, roomCode });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // --- DELETE : Retirer l'association utilisateur <-> salon ---
  if (req.method === 'DELETE') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (_) {}
      }
      const username = ((body && body.username) || req.query.username || req.query.user || '').trim().toLowerCase();
      const roomCode = ((body && (body.roomCode || body.room_code)) || req.query.room || req.query.room_code || '').trim().toUpperCase();

      if (!username || !roomCode) {
        return res.status(400).json({ error: 'Username et roomCode requis pour suppression' });
      }

      // Retirer du relais mémoire
      if (globalThis._cryptoChatUserRooms.has(username)) {
        globalThis._cryptoChatUserRooms.get(username).delete(roomCode);
      }

      // Supprimer dans Supabase
      try {
        await fetch(`${SUPABASE_URL}/rest/v1/user_rooms?username=eq.${encodeURIComponent(username)}&room_code=eq.${encodeURIComponent(roomCode)}`, {
          method: 'DELETE',
          headers: {
            'apikey': SUPABASE_SECRET,
            'Authorization': `Bearer ${SUPABASE_SECRET}`
          }
        });
      } catch (_) {}

      return res.status(200).json({ success: true, removed: roomCode, username });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Non autorisé' });
}

