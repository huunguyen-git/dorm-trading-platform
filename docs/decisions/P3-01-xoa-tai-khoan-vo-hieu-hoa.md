# P3-01 · Xóa tài khoản = vô hiệu hóa vĩnh viễn, không xóa dòng

Ngày: 01/12/2026 · Task: [P3-01](../specs/P3-01.md) · Căn cứ: [UC-15](../use-cases/UC-15.md), [UC-16](../use-cases/UC-16.md), [FR-01/FR-03/FR-12](../03-requirements.md)

## Lựa chọn

1. **Xóa = `thanh_viens.trang_thai_tai_khoan → 'VO_HIEU_HOA'`** (vô hiệu hóa vĩnh viễn). Không DELETE dòng `thanh_viens`/`tin_dangs`/`giao_dichs`; email và lịch sử giao dịch được bảo lưu theo hậu điều kiện UC-15/UC-16.
2. **Ẩn tin đăng thay vì xóa tin**: `NHAP|CHO_DUYET|CONG_KHAI|GIU_CHO → AN` với `ly_do_an='Tài khoản đã bị xóa'`, `closed_at` và `version+1`; `DA_RUT|HET_HAN|KET_THUC|AN` giữ nguyên. Khóa theo quy ước `thanh_viens → tin_dangs (ORDER BY ma_tin FOR UPDATE)`.
3. **Revoke MỌI client** (`auth_session` theo `user_id`, cả `mobile` lẫn `admin-web`) khi xóa — khác khóa tạm thời (UC-13 chỉ revoke admin-web). UC-16 chỉ revoke `user_id` mục tiêu nên phiên Kiểm duyệt viên sống.
4. **Vết kiểm duyệt qua CHECK mở rộng**: `V17` thêm `DELETE_ACCOUNT_SELF` / `DELETE_ACCOUNT_MODERATOR` vào `nhat_ky_kiem_duyet.action_type` (bọc `DO $$` idempotent); `details` JSONB ghi `hiddenListings`, `revokedSessions`, `initiatedBy`.
5. **Cấm xóa khi còn giao dịch đang xử lý** (`YEU_CAU|GIU_CHO|DANG_GIAO|CHO_XAC_NHAN|CHO_XU_LY`, cả hai vai) → 409 `ACTIVE_TRANSACTIONS`; đếm sau khi giữ khóa `thanh_viens` để không race với luồng đặt lịch.

## Lý do

- `VO_HIEU_HOA` đã được cổng đăng nhập/phiên/tìm kiếm/check-out chặn sẵn từ P1-05 — thêm cơ chế "đã xóa" thứ hai sẽ phân mảnh điều kiện bảo mật.
- Xóa dòng phá toàn vẹn tham chiếu (`giao_dichs`, `danh_gias`, `bao_caos`) và nghĩa vụ lưu vết kiểm duyệt (FR-12/NFR-01).
- Revoke mọi client vì tài khoản không còn quyền ở bất kỳ kênh nào; giữ session sống chỉ tạo lỗ hổng token còn hiệu lực.

## Tác động

- `docs/03-requirements.md` FR-01/FR-03: "xóa" trong hệ thống hiểu là vô hiệu hóa vĩnh viễn, khôi phục chỉ bằng can thiệp DB thủ công (không có endpoint).
- P3-05/P3-06 đọc `nhat_ky_kiem_duyet` phải chấp nhận 2 action type mới (V17).
- P4-02 E2E: luồng xóa trên mobile kết thúc bằng clear store + điều hướng về danh sách (token chết ngay, không thể relogin).
- Migration numbering: V15/V16 đã chiếm bởi nhánh khác → P3-01 dùng V17; các task sau đánh số tiếp từ V18.
