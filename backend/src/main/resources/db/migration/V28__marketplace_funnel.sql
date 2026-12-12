ALTER TABLE thanh_viens ADD COLUMN marketplace_demo BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE thanh_viens SET marketplace_demo = TRUE
WHERE lower(email) IN ('an.seller@gm.uit.edu.vn', 'binh.buyer@gm.uit.edu.vn', 'mod.demo@gm.uit.edu.vn');

CREATE TABLE marketplace_events (
    event_type VARCHAR(30) NOT NULL,
    event_key VARCHAR(80) NOT NULL,
    happened_at TIMESTAMPTZ NOT NULL,
    location_code VARCHAR(50),
    course_code VARCHAR(50),
    result_count BIGINT,
    displayed_count INT,
    completion_method VARCHAR(20),
    previous_stage VARCHAR(30),
    actor_type VARCHAR(20),
    PRIMARY KEY (event_type, event_key)
);
CREATE INDEX idx_marketplace_events_period ON marketplace_events(happened_at, event_type, location_code);
CREATE INDEX idx_marketplace_search_course ON marketplace_events(happened_at, course_code)
    WHERE event_type = 'SEARCH' AND course_code IS NOT NULL;
CREATE INDEX idx_marketplace_known_course ON tin_dangs(upper(trim(ma_mon_hoc))) WHERE ma_mon_hoc IS NOT NULL;

CREATE FUNCTION record_marketplace_listing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.trang_thai = 'CONG_KHAI'
        AND (TG_OP = 'INSERT' OR OLD.trang_thai <> 'CONG_KHAI')
        AND NOT EXISTS (SELECT 1 FROM thanh_viens WHERE user_id = NEW.nguoi_dang_id AND marketplace_demo) THEN
        INSERT INTO marketplace_events(event_type, event_key, happened_at, location_code, course_code)
        VALUES ('LISTING_PUBLISHED', NEW.ma_tin::text, COALESCE(NEW.published_at, NEW.created_at),
            NEW.ma_khu_vuc, left(upper(nullif(trim(NEW.ma_mon_hoc), '')), 50))
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER marketplace_listing_event AFTER INSERT OR UPDATE OF trang_thai ON tin_dangs
    FOR EACH ROW EXECUTE FUNCTION record_marketplace_listing();

CREATE FUNCTION record_marketplace_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM thanh_viens
        WHERE user_id IN (NEW.nguoi_mua_id, NEW.nguoi_ban_id) AND marketplace_demo) THEN
        INSERT INTO marketplace_events(event_type, event_key, happened_at, location_code, course_code)
        SELECT 'CONVERSATION_OPENED', NEW.ma_hoi_thoai::text, NEW.thoi_diem_tao, t.ma_khu_vuc,
            left(upper(nullif(trim(t.ma_mon_hoc), '')), 50)
        FROM tin_dangs t WHERE t.ma_tin = NEW.ma_tin
        ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER marketplace_conversation_event AFTER INSERT ON hoi_thoais
    FOR EACH ROW EXECUTE FUNCTION record_marketplace_conversation();

CREATE FUNCTION record_marketplace_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    stage VARCHAR(30);
    moment TIMESTAMPTZ;
    method VARCHAR(20);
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
            IF TG_OP = 'UPDATE' AND OLD.trang_thai = 'CHO_XU_LY' THEN method := 'MODERATOR';
            ELSIF TG_OP = 'UPDATE' AND OLD.trang_thai = 'CHO_XAC_NHAN' THEN method := 'OTP'; END IF;
        WHEN 'HUY' THEN
            stage := 'ORDER_CANCELLED'; moment := NEW.thoi_diem_huy;
            IF TG_OP = 'UPDATE' THEN prior_status := OLD.trang_thai; END IF;
            actor := CASE WHEN NEW.nguoi_huy_id = NEW.nguoi_mua_id THEN 'BUYER'
                WHEN NEW.nguoi_huy_id = NEW.nguoi_ban_id THEN 'SELLER'
                WHEN NEW.nguoi_huy_id IS NOT NULL OR prior_status = 'CHO_XU_LY' THEN 'MODERATOR' END;
        ELSE RETURN NEW;
    END CASE;
    INSERT INTO marketplace_events(event_type, event_key, happened_at, location_code, course_code,
        completion_method, previous_stage, actor_type)
    SELECT stage, NEW.ma_giao_dich::text, COALESCE(moment, CURRENT_TIMESTAMP), t.ma_khu_vuc,
        left(upper(nullif(trim(t.ma_mon_hoc), '')), 50), method, prior_status, actor
    FROM tin_dangs t WHERE t.ma_tin = NEW.ma_tin
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END;
$$;
CREATE TRIGGER marketplace_order_event AFTER INSERT OR UPDATE OF trang_thai ON giao_dichs
    FOR EACH ROW EXECUTE FUNCTION record_marketplace_order();
