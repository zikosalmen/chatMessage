/**
 * CryptoChat — Vercel Serverless Cloud Relay : Salons utilisateur
 * =================================================================
 * Gère l'association entre utilisateurs et salons dans le cloud.
 */

import crypto from 'crypto';

if (!globalThis._cryptoChatUserRooms) {
  globalThis._cryptoChatUserRooms = new Map(); // username -> Set of roomCodes
}
if (!globalThis._cryptoChatRoomSalts) {
  globalThis._cryptoChatRoomSalts = new Map(); // roomCode -> salt
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://zcfnwbaxmxrfbwdjsjde.supabase.co';
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || process.env.supabase_secret_key || 'sb_secret_nhmnXfN4yCwPOg8B4U1L7g_svZE2Tms';

function getQuery(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  try {
    const base = 'https://' + (req.headers?.host || 'cryptochat.salmen-cloud.site');
    const url = new URL(req.url, base);
    const q = {};
    for (const [k, v] of url.searchParams.entries()) {
      q[k] = v;
    }
    return q;
  } catch (_) {
    return {};
  }
}

async function parseBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      try { return JSON.parse(req.body); } catch (_) { return {}; }
    }
    if (typeof req.body === 'object') return req.body;
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      try { resolve(JSON.parse(raw)); } catch (_) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

function sendJson(res, statusCode, data) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  if (typeof res.json === 'function') {
    return res.status(statusCode).json(data);
  }
  return res.end(JSON.stringify(data));
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    return res.end();
  }

  const query = getQuery(req);

  // --- GET : Récupérer le sel d'un salon (?room=XXX-XXX) ou lister les salons d'un utilisateur ---
  if (req.method === 'GET') {
    const requestedRoom = (query.room || query.room_code || '').trim().toUpperCase();
    if (requestedRoom && !query.username && !query.user) {
      const preferredSalt = (query.preferredSalt || '').trim() || null;
      let salt = null;

      try {
        const rpcRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_or_create_room_salt`, {
          method: 'POST',
          headers: {
            'apikey': SUPABASE_SECRET,
            'Authorization': `Bearer ${SUPABASE_SECRET}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            p_room_code: requestedRoom,
            p_preferred_salt: preferredSalt
          })
        });
        if (rpcRes.ok) {
          const data = await rpcRes.json();
          if (typeof data === 'string' && data.trim()) {
            salt = data.trim();
          }
        }
      } catch (_) {}

      if (!salt) {
        if (!globalThis._cryptoChatRoomSalts.has(requestedRoom)) {
          const fallbackSalt = (preferredSalt && preferredSalt.length >= 16)
            ? preferredSalt
            : crypto.randomBytes(16).toString('hex');
          globalThis._cryptoChatRoomSalts.set(requestedRoom, fallbackSalt);
        }
        salt = globalThis._cryptoChatRoomSalts.get(requestedRoom);
      } else {
        globalThis._cryptoChatRoomSalts.set(requestedRoom, salt);
      }

      return sendJson(res, 200, { roomCode: requestedRoom, salt });
    }

    const username = (query.username || query.user || '').trim().toLowerCase();
    if (!username) {
      return sendJson(res, 200, []);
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

    return sendJson(res, 200, Array.from(memorySet));
  }

  // --- POST : Associer un utilisateur à un salon ---
  if (req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const username = (body.username || '').trim().toLowerCase();
      const roomCode = (body.roomCode || body.room_code || '').trim().toUpperCase();
      const userId = body.userId || body.user_id || `usr_${username}`;

      if (!username || !roomCode) {
        return sendJson(res, 400, { error: 'Username et roomCode requis' });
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

      return sendJson(res, 200, { success: true, username, roomCode });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  // --- DELETE : Retirer l'association utilisateur <-> salon ---
  if (req.method === 'DELETE') {
    try {
      const body = await parseBody(req);
      const username = ((body && body.username) || query.username || query.user || '').trim().toLowerCase();
      const roomCode = ((body && (body.roomCode || body.room_code)) || query.room || query.room_code || '').trim().toUpperCase();

      if (!username || !roomCode) {
        return sendJson(res, 400, { error: 'Username et roomCode requis pour suppression' });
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

      return sendJson(res, 200, { success: true, removed: roomCode, username });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  return sendJson(res, 405, { error: 'Méthode non autorisée' });
}
