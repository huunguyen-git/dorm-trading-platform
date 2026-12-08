ALTER TABLE thanh_viens
    ADD COLUMN IF NOT EXISTS avatar_object_key VARCHAR(255),
    ADD COLUMN IF NOT EXISTS avatar_content_type VARCHAR(64),
    ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS avatar_safety_status VARCHAR(32) NOT NULL DEFAULT 'CLEAN';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_thanh_viens_avatar_safety_status'
    ) THEN
        ALTER TABLE thanh_viens
            ADD CONSTRAINT chk_thanh_viens_avatar_safety_status
            CHECK (avatar_safety_status IN ('CLEAN', 'FLAGGED'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_thanh_viens_avatar_updated
    ON thanh_viens (user_id)
    WHERE avatar_object_key IS NOT NULL;
