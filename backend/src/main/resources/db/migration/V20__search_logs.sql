-- P3-06 / FR-15: log lượt tìm kiếm theo mã môn để xếp hạng "môn được tìm kiếm nhiều nhất" theo học kỳ.
-- Chỉ lưu mã môn (không lưu từ khóa tự do) để tránh ghi dữ liệu cá nhân và giữ bảng gọn.
CREATE TABLE IF NOT EXISTS lich_su_tim_kiem (
  ma_log BIGSERIAL PRIMARY KEY,
  ma_mon_hoc VARCHAR(50) NOT NULL,
  thoi_diem TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_lich_su_tim_kiem_mon_hoc_thoi_diem
  ON lich_su_tim_kiem(ma_mon_hoc, thoi_diem DESC);
