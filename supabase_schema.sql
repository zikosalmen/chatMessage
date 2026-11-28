-- ====================================================================
-- SCHEMA DE BASE DE DONNEES SUPABASE — APPLICATION CryptoChat
-- À exécuter dans le Supabase SQL Editor :
-- https://supabase.com/dashboard/project/zcfnwbaxmxrfbwdjsjde/sql
-- ====================================================================

-- 1. Table des utilisateurs (comptes persistants avec ID stable)
CREATE TABLE IF NOT EXISTS public.users (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Table d'association Utilisateurs <-> Salons (multi-salons par compte)
CREATE TABLE IF NOT EXISTS public.user_rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL,
    user_id TEXT,
    room_code TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(username, room_code)
);

-- 3. Table des messages chiffrés (AES-GCM) + photos et fichiers complets
CREATE TABLE IF NOT EXISTS public.messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_code TEXT NOT NULL,
    sender_id TEXT,
    sender_username TEXT NOT NULL,
    content TEXT, -- Contenu texte chiffré AES-GCM (Base64) OU données Base64 de la photo/fichier
    type TEXT DEFAULT 'CHAT_MESSAGE', -- CHAT_MESSAGE, PHOTO_MESSAGE, FILE_MESSAGE
    file_name TEXT,
    file_size BIGINT DEFAULT 0,
    file_type TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Index de performance
CREATE INDEX IF NOT EXISTS idx_messages_room_code ON public.messages(room_code);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON public.messages(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_sender_user ON public.messages(sender_username);
CREATE INDEX IF NOT EXISTS idx_users_username ON public.users(username);
CREATE INDEX IF NOT EXISTS idx_user_rooms_username ON public.user_rooms(username);
CREATE INDEX IF NOT EXISTS idx_user_rooms_code ON public.user_rooms(room_code);

-- 5. Politiques de sécurité RLS (Row Level Security)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Politiques pour la table "users"
DROP POLICY IF EXISTS "Allow select users" ON public.users;
CREATE POLICY "Allow select users" ON public.users FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow insert users" ON public.users;
CREATE POLICY "Allow insert users" ON public.users FOR INSERT WITH CHECK (true);

-- Politiques pour la table "user_rooms"
DROP POLICY IF EXISTS "Allow select user_rooms" ON public.user_rooms;
CREATE POLICY "Allow select user_rooms" ON public.user_rooms FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow insert user_rooms" ON public.user_rooms;
CREATE POLICY "Allow insert user_rooms" ON public.user_rooms FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Allow update user_rooms" ON public.user_rooms;
CREATE POLICY "Allow update user_rooms" ON public.user_rooms FOR UPDATE USING (true);

DROP POLICY IF EXISTS "Allow delete user_rooms" ON public.user_rooms;
CREATE POLICY "Allow delete user_rooms" ON public.user_rooms FOR DELETE USING (true);

-- Politiques pour la table "messages"
DROP POLICY IF EXISTS "Allow select messages" ON public.messages;
CREATE POLICY "Allow select messages" ON public.messages FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow insert messages" ON public.messages;
CREATE POLICY "Allow insert messages" ON public.messages FOR INSERT WITH CHECK (true);

-- 6. Activation de Supabase Realtime pour la synchronisation instantanée
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;
END $$;
