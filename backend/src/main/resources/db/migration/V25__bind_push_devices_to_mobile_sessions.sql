-- Older registrations have no reliable session identity. The app registers again on startup.
DELETE FROM thiet_bi_thong_bao;

ALTER TABLE thiet_bi_thong_bao
  ADD COLUMN session_id UUID NOT NULL UNIQUE REFERENCES auth_session(id) ON DELETE CASCADE;
