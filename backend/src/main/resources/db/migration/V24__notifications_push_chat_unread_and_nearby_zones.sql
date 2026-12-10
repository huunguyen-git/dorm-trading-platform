-- ==============================================================================
-- Flyway Migration V24: Push Notification Devices, Chat Read Watermarks &
-- Verified Làng Đại học ĐHQG-HCM Nearby Zones (Bcons, Metro, Landmarks)
-- ==============================================================================

-- 1. Bảng lưu Expo push token cho thông báo đẩy trên điện thoại
CREATE TABLE IF NOT EXISTS thiet_bi_thong_bao (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES thanh_viens(user_id) ON DELETE CASCADE,
  expo_push_token VARCHAR(255) NOT NULL UNIQUE,
  platform VARCHAR(20) NOT NULL DEFAULT 'android',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_thiet_bi_thong_bao_user
  ON thiet_bi_thong_bao(user_id);

-- 2. Mốc đã đọc theo từng bên trong hội thoại để đếm tin nhắn chưa đọc chính xác
ALTER TABLE hoi_thoais
  ADD COLUMN IF NOT EXISTS buyer_last_read_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS seller_last_read_at TIMESTAMPTZ;

UPDATE hoi_thoais
SET buyer_last_read_at = COALESCE(buyer_last_read_at, updated_at, CURRENT_TIMESTAMP),
    seller_last_read_at = COALESCE(seller_last_read_at, updated_at, CURRENT_TIMESTAMP)
WHERE buyer_last_read_at IS NULL OR seller_last_read_at IS NULL;

ALTER TABLE hoi_thoais
  ALTER COLUMN buyer_last_read_at SET NOT NULL,
  ALTER COLUMN buyer_last_read_at SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN seller_last_read_at SET NOT NULL,
  ALTER COLUMN seller_last_read_at SET DEFAULT CURRENT_TIMESTAMP;

-- 3. Bổ sung các khu vực lân cận có thật tại Làng Đại học Quốc gia TP.HCM
UPDATE khu_vucs
SET ten = 'Nhà Văn hóa Sinh viên'
WHERE ma_khu_vuc = 'NVH_SV';

INSERT INTO khu_vucs (ma_khu_vuc, ten, nhom, vi_do, kinh_do, hien_thi, thu_tu) VALUES
  ('CHO_DEM_LANG_DH', 'Chợ đêm Làng Đại học', 'LAN_CAN', 10.8780, 106.7995, TRUE, 10),
  ('HO_DA_LANG_DH', 'Hồ Đá Làng Đại học', 'LAN_CAN', 10.8776, 106.7906, TRUE, 11),
  ('BCONS_SUOI_TIEN', 'Chung cư Bcons Suối Tiên', 'LAN_CAN', 10.8715, 106.7972, TRUE, 12),
  ('BCONS_MIEN_DONG', 'Chung cư Bcons Miền Đông', 'LAN_CAN', 10.8732, 106.7968, TRUE, 13),
  ('BCONS_PLAZA', 'Chung cư Bcons Plaza', 'LAN_CAN', 10.8801, 106.7845, TRUE, 14),
  ('BCONS_CITY', 'Chung cư Bcons City', 'LAN_CAN', 10.8805, 106.7832, TRUE, 15),
  ('BCONS_GREEN_VIEW', 'Chung cư Bcons Green View', 'LAN_CAN', 10.8823, 106.7721, TRUE, 16),
  ('NEW_GALAXY', 'Chung cư New Galaxy', 'LAN_CAN', 10.8778, 106.7810, TRUE, 17),
  ('HONAS_RESIDENCE', 'Chung cư Honas Residence', 'LAN_CAN', 10.8902, 106.7865, TRUE, 18),
  ('GA_METRO_DHQG', 'Ga Metro Đại học Quốc gia', 'LAN_CAN', 10.8692, 106.8038, TRUE, 19),
  ('BX_MIEN_DONG_MOI', 'Bến xe Miền Đông mới', 'LAN_CAN', 10.8795, 106.8145, TRUE, 20),
  ('GO_DI_AN', 'GO! Dĩ An (Quốc lộ 1K)', 'LAN_CAN', 10.8828, 106.7715, TRUE, 21),
  ('KHU_TRO_DONG_HOA', 'Khu trọ Đông Hòa – Tân Lập', 'LAN_CAN', 10.8795, 106.7890, TRUE, 22),
  ('KHU_TRO_LINH_TRUNG', 'Khu trọ Linh Trung', 'LAN_CAN', 10.8655, 106.7945, TRUE, 23)
ON CONFLICT (ma_khu_vuc) DO NOTHING;
