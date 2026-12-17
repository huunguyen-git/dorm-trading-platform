-- V24 can insert a token without a session. Current senders require a live session join.
ALTER TABLE thiet_bi_thong_bao ALTER COLUMN session_id DROP NOT NULL;

-- The V24 upsert changes user_id but never supplies a session. Never carry an
-- earlier binding across that write, even if the same user signs in again.
CREATE FUNCTION detach_legacy_push_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.session_id := NULL;
    NEW.id := gen_random_uuid();
    RETURN NEW;
END;
$$;
CREATE TRIGGER detach_legacy_push_binding BEFORE UPDATE OF user_id ON thiet_bi_thong_bao
    FOR EACH ROW WHEN (NEW.id = OLD.id) EXECUTE FUNCTION detach_legacy_push_binding();

-- Keep the original idempotency key and tickets until the worker's retention cutoff.
-- Only the live device binding should cascade on session cleanup.
ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_session_id_fkey;
