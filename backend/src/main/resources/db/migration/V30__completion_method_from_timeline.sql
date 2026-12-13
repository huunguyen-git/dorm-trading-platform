-- Both a buyer and a moderator can complete an escalated order. The timeline
-- follows the status write in the same transaction and records the actual action.
CREATE OR REPLACE FUNCTION record_marketplace_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    stage VARCHAR(30);
    moment TIMESTAMPTZ;
    prior_status VARCHAR(30);
    actor VARCHAR(20);
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.trang_thai = NEW.trang_thai THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM thanh_viens
        WHERE user_id IN (NEW.nguoi_mua_id, NEW.nguoi_ban_id) AND marketplace_demo) THEN RETURN NEW; END IF;

    CASE NEW.trang_thai
        WHEN 'YEU_CAU' THEN stage := 'RESERVATION_CREATED'; moment := NEW.thoi_diem_tao;
        WHEN 'GIU_CHO' THEN stage := 'RESERVATION_ACCEPTED'; moment := NEW.updated_at;
        WHEN 'CHO_XAC_NHAN' THEN stage := 'DELIVERY_REPORTED'; moment := NEW.thoi_diem_bao_giao;
        WHEN 'HOAN_TAT' THEN
            stage := 'ORDER_COMPLETED'; moment := NEW.thoi_diem_hoan_tat;
        WHEN 'HUY' THEN
            stage := 'ORDER_CANCELLED'; moment := NEW.thoi_diem_huy;
            IF TG_OP = 'UPDATE' THEN prior_status := OLD.trang_thai; END IF;
            actor := CASE WHEN NEW.nguoi_huy_id = NEW.nguoi_mua_id THEN 'BUYER'
                WHEN NEW.nguoi_huy_id = NEW.nguoi_ban_id THEN 'SELLER'
                WHEN NEW.nguoi_huy_id IS NOT NULL OR prior_status = 'CHO_XU_LY' THEN 'MODERATOR' END;
        ELSE RETURN NEW;
    END CASE;
    INSERT INTO marketplace_events(event_type, event_key, happened_at, location_code, course_code,
        previous_stage, actor_type)
    SELECT stage, NEW.ma_giao_dich::text, COALESCE(moment, CURRENT_TIMESTAMP), t.ma_khu_vuc,
        left(upper(nullif(trim(t.ma_mon_hoc), '')), 50), prior_status, actor
    FROM tin_dangs t WHERE t.ma_tin = NEW.ma_tin
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE FUNCTION record_completion_method() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE marketplace_events
    SET completion_method = CASE NEW.hanh_dong WHEN 'COMPLETED_BY_OTP' THEN 'OTP' ELSE 'MODERATOR' END
    WHERE event_type = 'ORDER_COMPLETED' AND event_key = NEW.ma_giao_dich::text;
    RETURN NEW;
END;
$$;
CREATE TRIGGER marketplace_completion_method AFTER INSERT ON lich_su_trang_thai_giao_dich
    FOR EACH ROW WHEN (NEW.hanh_dong IN ('COMPLETED_BY_OTP', 'MODERATOR_DECIDED_COMPLETE'))
    EXECUTE FUNCTION record_completion_method();

UPDATE marketplace_events e
SET completion_method = CASE h.hanh_dong WHEN 'COMPLETED_BY_OTP' THEN 'OTP' ELSE 'MODERATOR' END
FROM lich_su_trang_thai_giao_dich h
WHERE e.event_type = 'ORDER_COMPLETED' AND e.event_key = h.ma_giao_dich::text
  AND h.hanh_dong IN ('COMPLETED_BY_OTP', 'MODERATOR_DECIDED_COMPLETE');
