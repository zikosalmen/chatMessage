/**
 * CryptoChat — Vercel Serverless Cloud Relay : Messages
 * ======================================================
 * Permet l'échange en temps réel et la persistance des messages,
 * photos et fichiers entre différents appareils (téléphone 4G, PC, tablettes).
 */

if (!globalThis._cryptoChatRooms) {
  globalThis._cryptoChatRooms = new Map();
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://zcfnwbaxmxrfbwdjsjde.supabase.co';
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || process.env.supabase_secret_key || '';
const SUPABASE_ANON = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';

async function supabaseFetch(req, path, options = {}) {
  const keysToTry = [SUPABASE_SECRET, SUPABASE_ANON].filter((k, i, arr) => k && arr.indexOf(k) === i);
  if (keysToTry.length === 0) return null;

  const sessionToken = req?.headers?.['x-session-token'];
  let lastRes = null;

  for (const key of keysToTry) {
    const headers = {
      ...(options.headers || {}),
      'apikey': key,
      'Authorization': `Bearer ${key}`
    };
    if (sessionToken && key === SUPABASE_ANON) {
      headers['x-session-token'] = sessionToken;
    }
    const res = await fetch(`${SUPABASE_URL}${path}`, { ...options, headers });
    lastRes = res;
    if (res.status !== 401) {
      return res;
    }
  }
  return lastRes;
}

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
  // En-têtes CORS universels
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-session-token'
  );

  if (req.method === 'OPTIONS') {
    res.statusCode = 200;
    return res.end();
  }

  const query = getQuery(req);

  // --- 1. RÉCUPÉRATION DES MESSAGES (GET) ---
  if (req.method === 'GET') {
    const roomCode = (query.room || query.room_code || '').trim().toUpperCase();
    const since = query.since ? parseInt(query.since, 10) : 0;

    if (!roomCode) {
      return sendJson(res, 400, { error: 'Code de salon requis (?room=XXX-XXX)' });
    }

    const memoryMessages = globalThis._cryptoChatRooms.get(roomCode) || [];

    // Essayer de récupérer également depuis Supabase
    let dbMessages = [];
    try {
      const response = await supabaseFetch(
        req,
        `/rest/v1/messages?room_code=eq.${encodeURIComponent(roomCode)}&order=created_at.asc&limit=150`
      );
      if (response && response.ok) {
        dbMessages = await response.json();
      } else if (response) {
        console.error('[api/messages GET] Supabase status:', response.status);
      }
    } catch (err) {
      console.error('[api/messages GET] Erreur Supabase:', err.message);
    }

    // Fusionner les messages mémoire et Supabase sans doublons
    const combinedMap = new Map();

    dbMessages.forEach(msg => {
      const media = msg.content || msg.data || '';
      const fName = msg.file_name || msg.fileName || null;
      const fSize = msg.file_size || msg.fileSize || 0;
      const fType = msg.file_type || msg.fileType || null;
      const ts = msg.created_at ? new Date(msg.created_at).getTime() : (msg.timestamp || Date.now());
      const id = msg.id || `${msg.sender_username}_${ts}_${fName || (media ? media.slice(0, 40) : '')}`;

      combinedMap.set(id, {
        id: msg.id,
        roomCode: msg.room_code || roomCode,
        room_code: msg.room_code || roomCode,
        sender: msg.sender_username,
        senderUsername: msg.sender_username,
        sender_username: msg.sender_username,
        senderId: msg.sender_id,
        sender_id: msg.sender_id,
        content: media,
        data: media,
        text: msg.text || (msg.type === 'CHAT_MESSAGE' ? media : ''),
        type: msg.type || 'CHAT_MESSAGE',
        fileName: fName,
        file_name: fName,
        fileSize: fSize,
        file_size: fSize,
        fileType: fType,
        file_type: fType,
        timestamp: ts,
        createdAt: msg.created_at || new Date(ts).toISOString(),
        created_at: msg.created_at || new Date(ts).toISOString()
      });
    });

    memoryMessages.forEach(msg => {
      const media = msg.data || msg.content || msg.text || '';
      const fName = msg.fileName || msg.file_name || null;
      const ts = msg.timestamp || (msg.createdAt ? new Date(msg.createdAt).getTime() : Date.now());
      const key = msg.id || `${msg.sender || msg.senderUsername}_${ts}_${fName || (media ? media.slice(0, 40) : '')}`;

      if (!combinedMap.has(key)) {
        combinedMap.set(key, msg);
      }
    });

    let result = Array.from(combinedMap.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

    if (since > 0) {
      result = result.filter(m => (m.timestamp || 0) > since);
    }

    return sendJson(res, 200, result);
  }

  // --- 2. ENVOI / SAUVEGARDE D'UN MESSAGE (POST) ---
  if (req.method === 'POST') {
    try {
      const body = await parseBody(req);
      if (!body) {
        return sendJson(res, 400, { error: 'Corps de requête vide' });
      }

      const roomCode = (body.roomCode || body.room_code || '').trim().toUpperCase();
      if (!roomCode) {
        return sendJson(res, 400, { error: 'Code de salon manquant' });
      }

      const sender = body.senderUsername || body.sender || 'Participant';
      const senderId = body.senderId || null;
      const rawContent = body.data || body.content || body.text || '';
      const type = body.type || 'CHAT_MESSAGE';
      const fileName = body.fileName || body.file_name || null;
      const fileSize = body.fileSize || body.file_size || 0;
      const fileType = body.fileType || body.file_type || null;
      const timestamp = body.timestamp || Date.now();

      const messageObj = {
        roomCode,
        room_code: roomCode,
        sender,
        senderUsername: sender,
        sender_username: sender,
        senderId,
        sender_id: senderId,
        content: rawContent,
        data: rawContent,
        text: body.text || (type === 'CHAT_MESSAGE' ? rawContent : ''),
        type,
        fileName,
        file_name: fileName,
        fileSize,
        file_size: fileSize,
        fileType,
        file_type: fileType,
        timestamp,
        createdAt: new Date(timestamp).toISOString(),
        created_at: new Date(timestamp).toISOString()
      };

      // 1. Sauvegarde immédiate dans le relais mémoire
      if (!globalThis._cryptoChatRooms.has(roomCode)) {
        globalThis._cryptoChatRooms.set(roomCode, []);
      }
      const roomList = globalThis._cryptoChatRooms.get(roomCode);
      roomList.push(messageObj);
      if (roomList.length > 250) roomList.shift();

      // 2. Sauvegarde persistante dans Supabase SEULEMENT si pas déjà inséré directement par le client
      let dbSynced = !!body.alreadyInDb;
      if (!body.alreadyInDb) {
        try {
          const dbRes = await supabaseFetch(req, '/rest/v1/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Prefer': 'return=minimal'
            },
            body: JSON.stringify({
              room_code: roomCode,
              sender_id: senderId,
              sender_username: sender,
              content: rawContent,
              type: type,
              file_name: fileName,
              file_size: fileSize,
              file_type: fileType,
              created_at: new Date(timestamp).toISOString()
            })
          });
          if (dbRes && dbRes.ok) {
            dbSynced = true;
          } else if (dbRes) {
            console.error('[api/messages POST] Supabase status:', dbRes.status, await dbRes.text().catch(() => ''));
          }
        } catch (err) {
          console.error('[api/messages POST] Erreur Supabase:', err.message);
        }
      }

      return sendJson(res, 200, { success: true, dbSynced, message: messageObj });

    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  return sendJson(res, 405, { error: 'Méthode non autorisée' });
}
