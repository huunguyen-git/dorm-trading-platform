-- P3-06 / FR-15: log lượt tìm kiếm theo mã môn (chỉ mã, không lưu từ khóa tự do để tránh dữ liệu cá nhân).
-- Đánh số V21 vì `upstream/main` đã có `V20__user_avatar.sql` (PR #52).
CREATE TABLE IF NOT EXISTS lich_su_tim_kiem (
  ma_log BIGSERIAL PRIMARY KEY,
  ma_mon_hoc VARCHAR(50) NOT NULL,
  thoi_diem TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Truy vấn thống kê lọc khoảng thoi_diem rồi mới gom theo mã môn nên thoi_diem phải đứng đầu.
CREATE INDEX IF NOT EXISTS idx_lich_su_tim_kiem_thoi_diem_mon_hoc
  ON lich_su_tim_kiem(thoi_diem, ma_mon_hoc);
