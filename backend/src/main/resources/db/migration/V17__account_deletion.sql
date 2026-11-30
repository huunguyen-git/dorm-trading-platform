-- P3-01 · Xóa Tài khoản Cá nhân & Người dùng (UC-15, UC-16)
-- Mở rộng nhat_ky_kiem_duyet.action_type cho hai hành động xóa tài khoản.
-- CHECK inline của V5 được PostgreSQL đặt tên tự sinh nhat_ky_kiem_duyet_action_type_check.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint c
        JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE c.conrelid = 'nhat_ky_kiem_duyet'::regclass
          AND c.conname = 'nhat_ky_kiem_duyet_action_type_check'
    ) THEN
        ALTER TABLE nhat_ky_kiem_duyet
            DROP CONSTRAINT nhat_ky_kiem_duyet_action_type_check;
    END IF;

    ALTER TABLE nhat_ky_kiem_duyet
        ADD CONSTRAINT nhat_ky_kiem_duyet_action_type_check
        CHECK (action_type IN (
            'UPDATE_IDENTITY',
            'LOCK_TEMPORARY',
            'LOCK_PERMANENT',
            'UNLOCK_MANUAL',
            'UNLOCK_EXPIRED_TEMP',
            'THRESHOLD_LOCK_TEMPORARY',
            'THRESHOLD_LOCK_PERMANENT',
            'DELETE_ACCOUNT_SELF',
            'DELETE_ACCOUNT_MODERATOR'
        ));
END
$$;
