-- ============================================================
-- CryptoChat — Activation de Supabase Realtime
-- ============================================================
-- Exécuter dans : Supabase Dashboard > SQL Editor
-- URL : https://supabase.com/dashboard/project/zcfnwbaxmxrfbwdjsjde/sql/new
-- ============================================================

-- 1. Activer Realtime sur la table "messages"
ALTER PUBLICATION supabase_realtime ADD TABLE messages;

-- 2. Vérifier que la publication est active (optionnel)
SELECT schemaname, tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime';

-- ============================================================
-- Note : Si la table "messages" n'existe pas encore, créez-la d'abord :
-- ============================================================
-- CREATE TABLE IF NOT EXISTS messages (
--   id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
--   room_code   TEXT NOT NULL,
--   sender_id   TEXT,
--   sender_username TEXT,
--   content     TEXT,
--   type        TEXT DEFAULT 'CHAT_MESSAGE',
--   file_name   TEXT,
--   file_size   BIGINT,
--   file_type   TEXT,
--   created_at  TIMESTAMPTZ DEFAULT NOW()
-- );
-- ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
-- CREATE POLICY "Lecture publique" ON messages FOR SELECT USING (true);
-- CREATE POLICY "Insertion publique" ON messages FOR INSERT WITH CHECK (true);
-- ALTER PUBLICATION supabase_realtime ADD TABLE messages;
