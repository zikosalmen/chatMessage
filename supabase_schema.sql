-- ====================================================================
-- SCHEMA DE BASE DE DONNEES SUPABASE — APPLICATION CryptoChat
-- À exécuter dans le Supabase SQL Editor :
-- https://supabase.com/dashboard/project/zcfnwbaxmxrfbwdjsjde/sql
-- ====================================================================

-- 1. Table des utilisateurs (comptes persistants avec ID stable)
-- Accès direct bloqué pour anon/authenticated : lecture/écriture uniquement via RPC SECURITY DEFINER ou service_role.
CREATE TABLE IF NOT EXISTS public.users (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Table des sessions applicatives (jetons générés à l'inscription / connexion)
-- Permet aux politiques RLS d'identifier l'utilisateur courant via le header x-session-token.
CREATE TABLE IF NOT EXISTS public.user_sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

-- 3. Table des salons (sel cryptographique aléatoire partagé local <-> cloud)
CREATE TABLE IF NOT EXISTS public.rooms (
    room_code TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Table d'association Utilisateurs <-> Salons (multi-salons par compte)
CREATE TABLE IF NOT EXISTS public.user_rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL,
    user_id TEXT,
    room_code TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(username, room_code)
);

-- 4. Table des messages chiffrés (AES-GCM) + photos et fichiers complets
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_code TEXT NOT NULL,
    sender_id TEXT,
    sender_username TEXT NOT NULL,
    content TEXT, -- Contenu texte chiffré AES-GCM (Base64) OU données Base64 de la photo/fichier
    type TEXT DEFAULT 'CHAT_MESSAGE', -- CHAT_MESSAGE, PHOTO_MESSAGE, FILE_MESSAGE, USER_JOINED, USER_LEFT
    file_name TEXT,
    file_size BIGINT DEFAULT 0,
    file_type TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Index de performance
CREATE INDEX IF NOT EXISTS idx_messages_room_code ON public.messages(room_code);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON public.messages(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_sender_user ON public.messages(sender_username);
CREATE INDEX IF NOT EXISTS idx_users_username ON public.users(username);
CREATE INDEX IF NOT EXISTS idx_users_username_lower ON public.users(lower(username));
CREATE INDEX IF NOT EXISTS idx_user_sessions_username ON public.user_sessions(username);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON public.user_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_user_rooms_username ON public.user_rooms(username);
CREATE INDEX IF NOT EXISTS idx_user_rooms_code ON public.user_rooms(room_code);
CREATE INDEX IF NOT EXISTS idx_rooms_code ON public.rooms(room_code);

-- ====================================================================
-- 6. FONCTIONS D'AUTHENTIFICATION & RESOLUTION DE SESSION (SECURITY DEFINER)
-- ====================================================================

-- Extrait et valide le nom d'utilisateur associé au header HTTP x-session-token
CREATE OR REPLACE FUNCTION public.current_session_username()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.username
  FROM public.user_sessions s
  WHERE s.token = NULLIF(
    trim(COALESCE((NULLIF(current_setting('request.headers', true), '')::jsonb ->> 'x-session-token'), '')),
    ''
  )
    AND s.expires_at > NOW()
  LIMIT 1;
$$;

-- Inscription sécurisée : ne renvoie jamais password_hash ni les autres comptes
CREATE OR REPLACE FUNCTION public.register_user(
  p_id TEXT,
  p_username TEXT,
  p_password_hash TEXT
)
RETURNS TABLE(
  success BOOLEAN,
  error TEXT,
  user_id TEXT,
  username TEXT,
  session_token TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_user TEXT := trim(COALESCE(p_username, ''));
  v_clean_id TEXT := COALESCE(NULLIF(trim(p_id), ''), 'usr_' || regexp_replace(lower(v_clean_user), '[^a-z0-9]', '_', 'g'));
  v_token TEXT;
BEGIN
  IF length(v_clean_user) < 2 OR length(v_clean_user) > 50 THEN
    RETURN QUERY SELECT false, 'Le pseudo doit comporter entre 2 et 50 caractères.'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  IF p_password_hash IS NULL OR length(trim(p_password_hash)) < 32 THEN
    RETURN QUERY SELECT false, 'Empreinte de mot de passe invalide.'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM public.users u WHERE lower(u.username) = lower(v_clean_user)) THEN
    RETURN QUERY SELECT false, 'Ce pseudo est déjà utilisé.'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  INSERT INTO public.users (id, username, password_hash)
  VALUES (v_clean_id, v_clean_user, trim(p_password_hash));

  -- Purger d'éventuelles sessions expirées et émettre un nouveau jeton CSPRNG (256 bits)
  DELETE FROM public.user_sessions WHERE expires_at <= NOW();
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  INSERT INTO public.user_sessions (token, user_id, username)
  VALUES (v_token, v_clean_id, v_clean_user);

  RETURN QUERY SELECT true, NULL::TEXT, v_clean_id, v_clean_user, v_token;
END;
$$;

-- Connexion sécurisée : vérifie le hash côté serveur sans jamais exposer password_hash au client
CREATE OR REPLACE FUNCTION public.login_user(
  p_username TEXT,
  p_password_hash TEXT
)
RETURNS TABLE(
  success BOOLEAN,
  error TEXT,
  user_id TEXT,
  username TEXT,
  session_token TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_user TEXT := trim(COALESCE(p_username, ''));
  v_user RECORD;
  v_token TEXT;
BEGIN
  SELECT u.id, u.username, u.password_hash
  INTO v_user
  FROM public.users u
  WHERE lower(u.username) = lower(v_clean_user)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'Compte introuvable.'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  IF v_user.password_hash <> trim(COALESCE(p_password_hash, '')) THEN
    RETURN QUERY SELECT false, 'Mot de passe incorrect.'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  DELETE FROM public.user_sessions WHERE expires_at <= NOW();
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  INSERT INTO public.user_sessions (token, user_id, username)
  VALUES (v_token, v_user.id, v_user.username);

  RETURN QUERY SELECT true, NULL::TEXT, v_user.id, v_user.username, v_token;
END;
$$;

-- Déconnexion : révoque le jeton de session courant
CREATE OR REPLACE FUNCTION public.logout_user(p_token TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_token IS NOT NULL AND trim(p_token) <> '' THEN
    DELETE FROM public.user_sessions WHERE token = trim(p_token);
  END IF;
END;
$$;

-- Récupère le sel aléatoire d'un salon ou le crée de manière atomique (partagé entre local Java et Cloud)
CREATE OR REPLACE FUNCTION public.get_or_create_room_salt(
  p_room_code TEXT,
  p_preferred_salt TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := upper(trim(COALESCE(p_room_code, '')));
  v_existing_salt TEXT;
  v_new_salt TEXT;
BEGIN
  IF length(v_code) < 3 OR length(v_code) > 32 THEN
    RETURN NULL;
  END IF;

  SELECT r.salt INTO v_existing_salt
  FROM public.rooms r
  WHERE r.room_code = v_code
  LIMIT 1;

  IF v_existing_salt IS NOT NULL THEN
    RETURN v_existing_salt;
  END IF;

  v_new_salt := NULLIF(trim(COALESCE(p_preferred_salt, '')), '');
  IF v_new_salt IS NULL OR length(v_new_salt) < 16 THEN
    v_new_salt := replace(gen_random_uuid()::text, '-', '');
  END IF;

  INSERT INTO public.rooms (room_code, salt)
  VALUES (v_code, v_new_salt)
  ON CONFLICT (room_code) DO NOTHING;

  SELECT r.salt INTO v_existing_salt
  FROM public.rooms r
  WHERE r.room_code = v_code
  LIMIT 1;

  RETURN v_existing_salt;
END;
$$;

-- ====================================================================
-- 7. POLITIQUES DE SECURITE RLS (ROW LEVEL SECURITY)
-- ====================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Verrouillage strict de "users" et "user_sessions" pour la clé publique anon / authenticated
REVOKE ALL ON public.users FROM anon, authenticated;
REVOKE ALL ON public.user_sessions FROM anon, authenticated;

GRANT EXECUTE ON FUNCTION public.current_session_username() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_user(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.login_user(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.logout_user(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_room_salt(TEXT, TEXT) TO anon, authenticated;

-- Politiques pour "users" : aucun accès direct (password_hash protégé)
DROP POLICY IF EXISTS "Allow select users" ON public.users;
DROP POLICY IF EXISTS "Allow insert users" ON public.users;
DROP POLICY IF EXISTS "Deny direct select users" ON public.users;
DROP POLICY IF EXISTS "Deny direct insert users" ON public.users;
DROP POLICY IF EXISTS "Deny direct update users" ON public.users;
DROP POLICY IF EXISTS "Deny direct delete users" ON public.users;

CREATE POLICY "Deny direct select users" ON public.users FOR SELECT TO anon, authenticated USING (false);
CREATE POLICY "Deny direct insert users" ON public.users FOR INSERT TO anon, authenticated WITH CHECK (false);
CREATE POLICY "Deny direct update users" ON public.users FOR UPDATE TO anon, authenticated USING (false);
CREATE POLICY "Deny direct delete users" ON public.users FOR DELETE TO anon, authenticated USING (false);

-- Politiques pour "user_sessions" : aucun accès direct
DROP POLICY IF EXISTS "Deny direct access user_sessions" ON public.user_sessions;
CREATE POLICY "Deny direct access user_sessions" ON public.user_sessions FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- Politiques pour "rooms" : lecture autorisée par salon valide, écriture bloquée (gérée par RPC get_or_create_room_salt)
DROP POLICY IF EXISTS "Select rooms" ON public.rooms;
DROP POLICY IF EXISTS "Deny write rooms" ON public.rooms;
DROP POLICY IF EXISTS "Deny update rooms" ON public.rooms;
DROP POLICY IF EXISTS "Deny delete rooms" ON public.rooms;

CREATE POLICY "Select rooms" ON public.rooms
  FOR SELECT TO anon, authenticated
  USING (length(trim(room_code)) BETWEEN 3 AND 32);

CREATE POLICY "Deny write rooms" ON public.rooms FOR INSERT TO anon, authenticated WITH CHECK (false);
CREATE POLICY "Deny update rooms" ON public.rooms FOR UPDATE TO anon, authenticated USING (false);
CREATE POLICY "Deny delete rooms" ON public.rooms FOR DELETE TO anon, authenticated USING (false);

-- Politiques pour "user_rooms" : chaque utilisateur ne voit et ne modifie que SES propres salons
DROP POLICY IF EXISTS "Allow select user_rooms" ON public.user_rooms;
DROP POLICY IF EXISTS "Allow insert user_rooms" ON public.user_rooms;
DROP POLICY IF EXISTS "Allow update user_rooms" ON public.user_rooms;
DROP POLICY IF EXISTS "Allow delete user_rooms" ON public.user_rooms;

CREATE POLICY "Select own user_rooms" ON public.user_rooms
  FOR SELECT TO anon, authenticated
  USING (lower(trim(username)) = lower(trim(public.current_session_username())));

CREATE POLICY "Insert own user_rooms" ON public.user_rooms
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    lower(trim(username)) = lower(trim(public.current_session_username()))
    AND length(trim(room_code)) BETWEEN 3 AND 32
  );

CREATE POLICY "Update own user_rooms" ON public.user_rooms
  FOR UPDATE TO anon, authenticated
  USING (lower(trim(username)) = lower(trim(public.current_session_username())))
  WITH CHECK (
    lower(trim(username)) = lower(trim(public.current_session_username()))
    AND length(trim(room_code)) BETWEEN 3 AND 32
  );

CREATE POLICY "Delete own user_rooms" ON public.user_rooms
  FOR DELETE TO anon, authenticated
  USING (lower(trim(username)) = lower(trim(public.current_session_username())));

-- Politiques pour "messages" :
-- 1) INSERT autorisé uniquement pour l'utilisateur authentifié par session ET membre du salon cible
-- 2) UPDATE / DELETE interdits aux clients (historique immuable côté client)
-- 3) SELECT scopé aux salons valides (contenu E2EE AES-GCM côté client ; requis par Supabase Realtime postgres_changes)
DROP POLICY IF EXISTS "Allow select messages" ON public.messages;
DROP POLICY IF EXISTS "Allow insert messages" ON public.messages;
DROP POLICY IF EXISTS "Select room messages" ON public.messages;
DROP POLICY IF EXISTS "Insert room messages by member" ON public.messages;
DROP POLICY IF EXISTS "Deny update messages" ON public.messages;
DROP POLICY IF EXISTS "Deny delete messages" ON public.messages;

CREATE POLICY "Select room messages" ON public.messages
  FOR SELECT TO anon, authenticated
  USING (
    room_code IS NOT NULL
    AND length(trim(room_code)) BETWEEN 3 AND 32
  );

CREATE POLICY "Insert room messages by member" ON public.messages
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    lower(trim(sender_username)) = lower(trim(public.current_session_username()))
    AND length(trim(room_code)) BETWEEN 3 AND 32
    AND type IN ('CHAT_MESSAGE', 'PHOTO_MESSAGE', 'FILE_MESSAGE', 'USER_JOINED', 'USER_LEFT')
    AND content IS NOT NULL
    AND length(content) <= 6000000
    AND EXISTS (
      SELECT 1
      FROM public.user_rooms ur
      WHERE upper(trim(ur.room_code)) = upper(trim(messages.room_code))
        AND lower(trim(ur.username)) = lower(trim(public.current_session_username()))
    )
  );

CREATE POLICY "Deny update messages" ON public.messages
  FOR UPDATE TO anon, authenticated
  USING (false);

CREATE POLICY "Deny delete messages" ON public.messages
  FOR DELETE TO anon, authenticated
  USING (false);

-- ====================================================================
-- 8. ACTIVATION DE SUPABASE REALTIME POUR LA SYNCHRONISATION INSTANTANEE
-- ====================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;
END $$;
