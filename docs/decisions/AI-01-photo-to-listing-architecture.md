# Quyết định kỹ thuật AI-01 · Kiến trúc Chụp ảnh → Tự điền bài đăng (Photo-to-Listing)

## 1. Bối cảnh và vấn đề cần giải quyết

Báo cáo [rà soát sàn 12/12/2026](../ra-soat-san-thuong-mai-2026-12-12.md) chỉ ra rào cản lớn nhất khi sinh viên đăng bán/cho tặng đồ cũ KTX là phải tự gõ nhiều trường (`Tiêu đề`, `Danh mục`, `Tình trạng`, `Mô tả`, và thêm `Mã môn học`/`Tên môn học`/`Tác giả` cho giáo trình), dẫn đến tin thiếu thông tin hoặc mô tả tình trạng thiếu trung thực.

Tính năng `AI-01` giải quyết toàn diện bài toán này trên cả `CreateListingScreen` (`UC-10`) và `InventoryFormScreen` (`UC-09`): chụp/chọn 1–5 ảnh thực tế → nhận diện món đồ, quét mã vạch ISBN sau bìa sách, phát hiện trung thực vết trầy xước/gáy sờn, nhắc chụp thêm đúng góc còn thiếu hoặc chụp lại ảnh mờ/tối, và điền sẵn toàn bộ form với khả năng chỉnh sửa/hoàn tác hoàn toàn thuộc về người bán.

## 2. Các quyết định kiến trúc chính

### 2.1. Pipeline lai 4 tầng trên Backend (`com.dormtrading.catalog.ai`)

Thay vì gọi trực tiếp LLM từ Mobile (rò rỉ API key, không kiểm soát được SSRF/quyền sở hữu media, không có barcode deterministic và không có cache dùng chung), toàn bộ pipeline đặt sau `POST /api/v1/listings/ai-draft` trên Spring Boot:

1. **Tầng 1 — Kiểm quyền & chống SSRF (`NFR-01`)**:
   - Xác thực tài khoản `MEMBER` ở trạng thái `HOAT_DONG` (chặn `BI_KHOA`/`VO_HIEU_HOA`/`CHO_KICH_HOAT`).
   - Chỉ chấp nhận 1–5 đường dẫn chuẩn nội bộ `/api/v1/media/{uuid}` khớp regex chặt; từ chối URL ngoài (`400 INVALID_INPUT`) để loại bỏ nguy cơ SSRF.
   - Đọc byte ảnh trực tiếp từ kho ảnh cục bộ của hệ thống sau khi đối chiếu `media_files.owner_id = callerId` (`404 MEDIA_NOT_FOUND` nếu ảnh không tồn tại hoặc thuộc người khác). Không sử dụng kho ảnh riêng tư (ảnh thẻ SV, bằng chứng tranh chấp/khiếu nại).
2. **Tầng 2 — Phân tích xác định & Kiểm soát bộ nhớ (Deterministic Pre-Processing)**:
   - `ImageQualityAnalyzer`: kiểm tra kích thước header (`<= 8192px`, `<= 40MP`) trước khi cấp phát pixel và giải mã có subsampling (`ImageReadParam.setSourceSubsampling`, cạnh `<= 1600px`) từng ảnh một rồi giải phóng ngay sau Stage 2 nhằm tránh OOM khi gửi 5 ảnh độ phân giải cao. Chấm độ nét bằng phương sai Laplacian 4-lân cận (`BLURRY < 45`, `SLIGHTLY_BLURRY < 105`), độ sáng luminance (`TOO_DARK < 48`, `OVEREXPOSED > 228`), độ phân giải (`< 420px`), phân biệt WebP hợp lệ (`VP8X`/`VP8L`/`VP8 `) với tệp non-WebP lỗi (`POOR` + `UNREADABLE`), và nén cạnh về `<= 1024px` JPEG (`0.85`) cho Vision API.
   - `BarcodeScannerService`: giới hạn ảnh quét ở `<= 1600px` rồi quét đa lượt bằng ZXing (`3.5.3`) (toàn ảnh, xoay 90°, các vùng cắt nửa dưới/góc dưới phải/góc dưới trái bìa sau sách và ảnh tăng tương phản xám), kiểm tra checksum và chuẩn hóa ISBN-10 ↔ ISBN-13.
   - `IsbnLookupService` + `CourseCatalogMatcher`: đối chiếu danh mục sách/môn học ĐHQG-HCM/UIT tích hợp sẵn kết hợp tra cứu trực tuyến Open Library & Google Books (giới hạn tối đa 2 ISBN ngoài / `4s` ngân sách mỗi request, cache giới hạn 500 mục có TTL `24h` hit / `10m` miss xác thực, tuyệt đối không cache lỗi mạng/5xx/timeout và khôi phục cờ `Thread.currentThread().interrupt()` khi bị ngắt).
3. **Tầng 3 — Cổng Vision tương thích OpenAI (`OpenAiCompatibleVisionClient`)**:
   - Hỗ trợ mọi gateway chuẩn OpenAI Chat Completions (`/v1/chat/completions`), đã kiểm chứng thực tế với **9Router** (`http://127.0.0.1:20128/v1`) và **OpenCode Free**.
   - **Ép `HttpClient.Version.HTTP_1_1`**: tránh lỗi upgrade `h2c` của Java 21 `HttpClient` khi gọi gateway Node.js local, giảm thời gian phát hiện lỗi từ timeout `35s` xuống `< 1.2s`.
   - **Chuỗi model chính + dự phòng có ngân sách thời gian tổng (`total-budget-seconds = 55s`) & cooldown có chọn lọc**: giữ model chính `oc/muse-spark-1.3-contributor-free`; bỏ qua model đang cooldown khi còn model khỏe mạnh; chỉ đánh dấu cooldown toàn cục với `404`/`429`/`5xx`/lỗi mạng hoặc `400` do model không khả dụng (không cooldown toàn cục khi gặp `400` payload cục bộ); dừng ngay không retry khi gặp `401`/`403`; trích JSON an toàn theo từng ứng viên `{...}` hợp lệ.
   - **Ngân sách `max_tokens = 8192` & `timeout = 45s`**: đảm bảo model reasoning ẩn như `oc/muse-ember-1.1-free` xuất đủ JSON hoàn chỉnh (`finish_reason=stop`, độ trễ thực tế `9–14s`, chi phí `$0`).
4. **Tầng 4 — Hậu kiểm chống ảo giác, Cache theo chủ sở hữu & Dọn dẹp định kỳ (`V31`)**:
   - Mọi `categoryId` gợi ý phải khớp danh sách `danh_mucs` thực tế trong PostgreSQL.
   - Chỉ điền `courseCode`/`courseName`/`author`/`edition` khi `isTextbook = true` (hoặc danh mục `GT_*`); tự động xóa sạch các trường giáo trình nếu món đồ không phải sách.
   - Nếu `ImageQualityAnalyzer` phát hiện ảnh `POOR` (`BLURRY`/`TOO_DARK`/`OVEREXPOSED`/`UNREADABLE`) mà Vision bỏ sót, backend tự chèn nhắc nhở `retakePhotoIndex` tương ứng vào `missingAngles`.
   - Kết quả được lưu đệm tại bảng `ai_listing_draft_cache` (`V31__ai_listing_draft_cache.sql`) theo khóa `(owner_id, cache_key)` gồm SHA-256 của `(promptVersion, contextMode, sha256 ảnh, sellerHint)`, ánh xạ lại `photoQuality[].mediaUrl` theo URL request hiện tại khi cache hit, và tự dọn dòng hết hạn theo lô bằng `AiListingDraftCacheCleanupScheduler` tận dụng chỉ mục `idx_ai_listing_draft_expires`.
   - Giới hạn tần suất theo tài khoản (sliding window `25 lượt / 10 phút`, trả `429 RATE_LIMITED` kèm `Retry-After`, tự dọn bucket rỗng tránh rò rỉ bộ nhớ, và hoàn lại lượt nếu gateway trả `503` hoặc tính năng đang tắt).

### 2.2. Thiết kế trải nghiệm Mobile & Cầu nối Kho đồ (`UC-09 → UC-10`)

- **Ngôn ngữ thiết kế UniPass**: `AiPhotoAssistantCard` dùng bảng màu Warm Espresso / Warm Paper / Terracotta / Emerald theo token `mobile/src/theme.ts` (không dùng màu tím AI phổ thông, không đưa thuật ngữ nội bộ `UC-xx`/`FR-xx` ra UI).
- **Bảo vệ quyền kiểm soát của người bán**:
  - Tự điền chỉ ghi vào ô đang trống hoặc ô đang giữ gợi ý AI (`overwriteExisting: false` cho cả chụp bổ sung góc thiếu lẫn bấm **Thử lại**); mọi ô người bán sửa tay (kể cả chọn preset tình trạng/giá, chip danh mục, trường giáo trình hay ô tên/tình trạng trong `InventoryFormScreen`) đều được gỡ đánh dấu AI ngay lập tức và chỉ ghi đè khi người bán chủ động bấm `Điền đè (N)`.
  - Đọc state mới nhất qua ref (`aiFormStateRef`), gắn `AbortController` kèm timeout `65s` + hủy khi unmount để không bị stale closure nếu người bán tiếp tục nhập liệu trong lúc AI đang phân tích; `retakePhotoIndex` ánh xạ động theo `mediaUrl` để không thay nhầm ảnh sau khi người dùng xóa hoặc đổi thứ tự ảnh.
  - Giá gợi ý chỉ hiển thị dạng tùy chọn không ràng buộc kèm nút **Áp dụng** 1 chạm; phần chất lượng ảnh và ghi chú ngoại hình chỉ xuất hiện khi thực sự có điểm cần lưu ý để tránh rối giao diện.
- **Chụp bổ sung góc thiếu tăng dần**: Mục *Góc nên chụp thêm* hiển thị tối đa 2 góc quan trọng nhất gắn trực tiếp nút **Chụp** / **Chụp lại #N** và **Thư viện**; sau khi chụp thêm/thay thế, hệ thống tự tải ảnh lên và cập nhật lại toàn bộ bộ ảnh mà vẫn bảo toàn các ô người bán tự sửa.
- **Cầu nối 1 chạm với Kho đồ (`UC-09 → UC-10`)**: Vì `FR-04` yêu cầu mọi tin đăng phải gắn đồ vật vật lý trong Kho đồ, khi người bán chụp ảnh ở màn `CreateListingScreen` lúc chưa chọn đồ vật, thẻ `Tự điền từ ảnh` hiển thị nút **Lưu vào Kho đồ & gắn ngay** — ưu tiên giá trị người bán đã chỉnh sửa trên form, chuẩn hóa lỗi qua `isRestrictedError`/`extractApiError`, và tự động gắn món mới vào form mà không phá vỡ ràng buộc nghiệp vụ `FR-04`/`FR-05`.
- **Hiển thị ảnh riêng tư ổn định trên Android Expo Go**: Dùng `MediaImage` trên cả `AiPhotoAssistantCard`, `ListingImageManager`, `InventoryPickerSection` và `InventoryFormScreen` (`InventoryThumb`), không double-fetch khi có `onError` và phát `onError` ngay khi tải ảnh nội bộ thất bại để giữ nguyên luồng **Không tải được ảnh · Thử lại** (`F-02` / `F-22`).

## 3. Tác động và đánh đổi

- **Phụ thuộc mới**: `com.google.zxing:core:3.5.3` và `com.google.zxing:javase:3.5.3` trên `backend/pom.xml` (thuần Java, không cần thư viện native C/C++).
- **Migration**: Thêm `V31__ai_listing_draft_cache.sql` (chỉ thêm bảng mới `ai_listing_draft_cache` + index `expires_at`, không sửa bảng nghiệp vụ hiện hữu).
- **Bảo mật cấu hình**: `AI_VISION_API_KEY` để trống trong `.env.example` và `application.properties`; khi chưa cấu hình hoặc gateway tạm ngưng, API trả `503 AI_SERVICE_UNAVAILABLE` với hướng dẫn êm để người bán vẫn nhập thủ công bình thường, không làm gián đoạn luồng đăng tin cốt lõi.
- **Hạn chế đã biết**: Một số model miễn phí trên OpenCode có thể bị xoay vòng/tạm ngưng (như `oc/muse-spark-1.3-contributor-free` tại thời điểm kiểm thử trả HTTP 400 từ upstream) nên cơ chế fallback + cooldown là bắt buộc; khi triển khai production khuyến nghị cấu hình thêm endpoint/model trả phí ổn định qua biến môi trường `AI_VISION_MODEL` / `AI_VISION_FALLBACK_MODELS`.
