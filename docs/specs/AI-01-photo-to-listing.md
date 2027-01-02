# AI-01 · Chụp ảnh món đồ → Tự điền sẵn bài đăng bán (Photo-to-Listing)

| Phân công | Nội dung |
|---|---|
| Phase, UC và actor (hoặc mục tiêu hạ tầng) | Hạng mục tích hợp AI ngoài 30 task (khởi nguồn từ [báo cáo rà soát 12/12/2026](../ra-soat-san-thuong-mai-2026-12-12.md#1-từ-ảnh-đồ-thật-tới-bản-nháp-đã-điền)) · Hỗ trợ [UC-09](../use-cases/UC-09.md) (Kho đồ cá nhân) & [UC-10](../use-cases/UC-10.md) (Đăng tin mới) · Actor: Thành viên (`ROLE_MEMBER`, trạng thái `HOAT_DONG`) |
| Người phụ trách / người review | Nhóm 14 · Đề xuất rà bằng `$ooad-review Rà AI-01 trước bàn giao` |
| Phụ thuộc / người nhận kết quả | Kế thừa media nội bộ (`P2-01`), kho đồ (`P1-03`/`UC-09`), danh mục & đăng tin (`P2-01`/`UC-10`), xác thực (`P1-01`). Bàn giao lên nhánh `feat/AI-01-photo-to-listing-autofill` |
| Vùng file từng agent được sửa | Backend: `backend/src/main/java/com/dormtrading/catalog/ai/**`, `V31__ai_listing_draft_cache.sql`, `pom.xml`, `application.properties`, `application-test.properties`, `backend/src/test/java/com/dormtrading/catalog/ai/**`; Mobile: `mobile/src/ai/**`, `mobile/src/components/AiPhotoAssistantCard.tsx`, `ListingFormContent.tsx`, `InventoryFormScreen.tsx`, `MediaImage.tsx`, `ListingImageManager.tsx`, `InventoryPickerSection.tsx`, `Icon.tsx`, `sellerApi.ts`; Docs & Config: `.env.example`, `docs/01-architecture.md`, `docs/02-roadmap-todo.md`, `docs/specs/AI-01-photo-to-listing.md`, `docs/decisions/AI-01-photo-to-listing-architecture.md` |

## Phạm vi và hợp đồng

- **Tiền điều kiện**:
  - Người dùng đã đăng nhập với vai trò `MEMBER` và trạng thái tài khoản `HOAT_DONG`.
  - Ảnh món đồ đã được tải lên qua `POST /api/v1/media/images` (gỡ EXIF/GPS/XMP, trả đường dẫn nội bộ `/api/v1/media/{uuid}`).
  - Máy chủ cấu hình Vision Gateway tương thích OpenAI qua biến môi trường (`AI_VISION_BASE_URL`, `AI_VISION_API_KEY`, `AI_VISION_MODEL`, `AI_VISION_FALLBACK_MODELS`).
- **Hợp đồng API**:
  - `POST /api/v1/listings/ai-draft` (`Authorization: Bearer <token>`, `ROLE_MEMBER`)
  - **Input JSON**:
    ```json
    {
      "mediaUrls": ["/api/v1/media/<uuid-1>", "/api/v1/media/<uuid-2>"],
      "contextMode": "LISTING",
      "sellerHint": "Mới dùng 1 học kỳ, còn hộp",
      "forceRefresh": false
    }
    ```
  - **Output JSON (`200 OK`)**: `draftId`, `cached`, `modelUsed`, `latencyMs`, `detectedItemSummary`, `overallConfidence` (`HIGH|MEDIUM|LOW`), `isTextbook`, `suggested` (`itemName`, `title`, `categoryId`, `categoryName`, `condition`, `description`, `courseCode`, `courseName`, `author`, `edition`, `suggestedPriceVnd`, `priceHintNote`), `fieldMeta`, `barcodes[]`, `defects[]`, `photoQuality[]`, `missingAngles[]`.
  - **Mã lỗi kiểm soát**:
    - `400 INVALID_INPUT`: danh sách rỗng, > 5 ảnh, hoặc chứa URL ngoài không khớp `/api/v1/media/{uuid}` (chống SSRF).
    - `401 UNAUTHORIZED` / `403 ACCOUNT_RESTRICTED`: chưa đăng nhập hoặc tài khoản `BI_KHOA`/`CHO_KICH_HOAT`/`VO_HIEU_HOA`.
    - `404 MEDIA_NOT_FOUND`: ảnh không tồn tại hoặc không thuộc `owner_id` người gọi (`NFR-01`).
    - `429 RATE_LIMITED`: vượt ngưỡng 25 lượt / 10 phút theo tài khoản (kèm header `Retry-After`; lỗi `503` không tiêu tốn hạn mức).
    - `503 AI_SERVICE_DISABLED` / `AI_SERVICE_UNAVAILABLE`: tính năng tắt hoặc gateway/model bận (client vẫn cho nhập thủ công bình thường).
- **Hậu điều kiện**:
  - Lưu bản đệm đọc lại theo `(owner_id, cache_key)` tại `ai_listing_draft_cache` (`V31`), ánh xạ lại `photoQuality[].mediaUrl` theo URL yêu cầu hiện tại khi cache hit, tự dọn bản ghi hết hạn qua `AiListingDraftCacheCleanupScheduler`, và không tự tạo hay tự công khai `tin_dangs` hoặc `do_vats`.
  - Người bán toàn quyền chỉnh sửa từng ô, hoàn tác toàn bộ gợi ý (`Hoàn tác`), chụp thêm/chụp lại góc còn thiếu, hoặc bấm 1 chạm **Lưu vào Kho đồ & gắn ngay** (`POST /api/v1/inventory`) trước khi công khai tin theo đúng quy trình `UC-09 → UC-10`.

## Tiêu chí nghiệm thu

| UC và actor hoặc mục tiêu hạ tầng | Mã yêu cầu và điều khoản áp dụng | Tình huống và kết quả mong đợi | Kết quả thực tế |
|---|---|---|---|
| [UC-10](../use-cases/UC-10.md) · Thành viên đăng tin | FR-04, FR-05, FR-08, NFR-01 | **Luồng chính — Chụp/chọn ảnh giáo trình có mã vạch ISBN**: quét mã EAN-13 bằng ZXing, tra cứu sách & khớp mã môn học UIT (`SE100`), phát hiện khuyết điểm trung thực, nhắc chụp góc thiếu (mục lục/bìa trước/gáy), tự điền sẵn các trường, vẫn cho sửa & hoàn tác, cầu nối 1 chạm tạo đồ vật Kho đồ giữ nguyên ràng buộc `FR-04`/`FR-05`. | **Đạt.** Kiểm chứng ở `AiListingUnitTest`, `AiListingApiIntegrationTest`, `AiPhotoAssistant.test.tsx`, Live 9Router E2E (`TEST E`: `9780133943030` → `SE100`, `13.2s`) và Live MuMu Android 15 (tự điền 7 trường, thẻ ISBN xanh, 2 vết nhẹ ở bìa, 3 góc thiếu, bấm *Lưu nhanh vào Kho đồ & tự động gắn* nâng tiến độ `3/4 mục` và hiện món trong *Kho đồ cá nhân*). |
| [UC-10](../use-cases/UC-10.md) · Thành viên đăng tin | FR-04, FR-08 | **Luồng chính — Đồ gia dụng / điện tử nhiều ảnh (Casio, quạt đứng, sách CNTT)**: nhận diện chính xác món đồ, gán đúng danh mục `danh_mucs`, không điền nhầm `courseCode`/`author` cho đồ không phải sách, nhắc đúng góc thiếu theo loại món (màn hình bật nguồn, tem thông số quạt, phích cắm, mục lục sách). | **Đạt.** Live 9Router E2E: `TEST A` Casio fx-580VN X (`TB_DIEN_TU`, `10.6s`), `TEST C` Quạt đứng 2 ảnh (`THIET_BI_DIEN`, `12.5s`), `TEST D` Kệ sách CNTT (`GT_CNTT`, `IT002`, `13.5s`). |
| [UC-09](../use-cases/UC-09.md) · Thành viên quản lý kho | FR-04, NFR-01 | **Luồng chính — Tự điền nhanh khi thêm đồ vật vào Kho đồ**: chụp/chọn ảnh trên `InventoryFormScreen` (`contextMode="INVENTORY"`), điền tên ngắn gọn, tình trạng trung thực và ảnh thực tế, hỗ trợ hoàn tác. | **Đạt.** `AiPhotoAssistant.test.tsx` (ca `InventoryFormScreen`) PASS; kiểm tra trực quan màn *Thêm đồ vật* trên MuMu Android 15 gọn, rõ, không tràn khung. |
| Hạ tầng AI & Bảo mật (`NFR-01`) | NFR-01 (quyền sở hữu & dữ liệu) | **Ngoại lệ — Chống SSRF & truy cập chéo ảnh người khác**: từ chối URL ngoài / > 5 ảnh (`400 INVALID_INPUT`), từ chối ảnh thuộc tài khoản khác (`404 MEDIA_NOT_FOUND`), chặn tài khoản `BI_KHOA` (`403`), cô lập cache `V31` theo `owner_id` kể cả khi trùng `sha256`, ánh xạ lại `mediaUrl` khi cache hit và dọn dòng hết hạn qua scheduler. | **Đạt.** `AiListingApiIntegrationTest` (6/6 Testcontainers PostgreSQL 16) xác minh URL ngoài / > 5 ảnh trả `400 INVALID_INPUT`, ảnh tài khoản khác trả `404`, tài khoản `BI_KHOA` trả `403`, cô lập cache chéo tài khoản cùng `sha256`, remap `photoQuality[].mediaUrl` khi tái tải lên cùng ảnh, dọn cache hết hạn qua `AiListingDraftCacheCleanupScheduler`, và `429 RATE_LIMITED` kèm `Retry-After` không bị trừ lượt bởi `503`. |
| Hạ tầng AI & Chất lượng ảnh | NFR-01 / tính bền bỉ & bộ nhớ | **Ngoại lệ — Ảnh độ phân giải cao/lỗi/mờ/tối, model lỗi, bảo vệ chỉnh sửa thủ công**: giải mã subsampling `<= 1600px` xử lý tuần tự từng ảnh chống OOM; ảnh lỗi non-WebP gắn `POOR`/`UNREADABLE`; tổng ngân sách thời gian failover `55s` + không cooldown toàn cục cho `400` payload cục bộ; ISBN cache có TTL & không cache lỗi tạm thời; bảo toàn mọi ô sửa tay khi chụp bổ sung góc thiếu / bấm *Thử lại* / đang gõ dở và hủy request khi unmount. | **Đạt.** `AiListingUnitTest` (10/10) kiểm chứng Laplacian blur/dark/overexposed/low-res, WebP hợp lệ, ảnh lỗi non-WebP, ảnh 4000×3000 subsampled `<= 1600px`, xoay 90° barcode, `401`/`429`/`5xx`/budget cap/local-400/trích JSON có `{` đầu chuỗi, và `IsbnLookupService` TTL + không cache lỗi 5xx; `AiPhotoAssistant.test.tsx` (10/10) kiểm chứng `503`/`429`/`403`, bảo toàn mọi ô sửa tay, `retakePhotoIndex` theo `mediaUrl` sau đổi thứ tự, gõ đồng thời + `AbortController`, và hồi quy `MediaImage` + `ListingImageManager` (`F-02`). |

## Bàn giao

- **Kết quả kiểm chứng tự động (sau lượt xử lý toàn bộ nhận xét review PR #72)**:
  - **Backend** (`.\mvnw.cmd test "-Dtest=AiListingUnitTest,AiListingApiIntegrationTest,MediaUploadApiTest,ListingApiTest,InventoryIntegrationTest"` trên JDK 21 + PostgreSQL 16.16 Testcontainers, Flyway `V1 → V31`): **48/48 PASS** (`AiListingUnitTest` 10/10, `AiListingApiIntegrationTest` 6/6, `InventoryIntegrationTest` 18/18, `ListingApiTest` 10/10, `MediaUploadApiTest` 4/4).
  - **Mobile** (`npm.cmd run lint`, `npm.cmd test`, `npm.cmd run build`): `tsc --noEmit` **0 lỗi**, Jest **23/23 suite · 418/418 PASS** (gồm `AiPhotoAssistant.test.tsx` 10/10), Expo Android export **đạt** (`1067 modules · 3.8MB`).
  - **Live E2E 9Router + Spring Boot + PostgreSQL (`verify-live-ai.mjs`)**: **5/5 kịch bản PASS** (`Casio fx-580VN X` `10.6s`, cache hit V31 `30ms`, quạt đứng 2 ảnh `12.5s`, sách CNTT `13.5s`, bìa sau sách mã vạch ISBN-13 thật `9780133943030 → SE100` `13.2s`).
  - **Live Android 15 (MuMu Player · Expo Go)**: đã kiểm chứng tương tác đầy đủ màn *Đăng tin mới* (chọn ảnh thật, tiến trình 3 bước, thẻ ISBN khớp `SE100`, ảnh thu nhỏ qua `MediaImage`, 3 thẻ gợi ý góc thiếu với nút `Chụp góc này`/`Thư viện`, nhận xét khuyết điểm trung thực, giá tham khảo, tự điền 7 trường, bấm 1 chạm *Lưu nhanh vào Kho đồ & tự động gắn* nâng tiến độ `3/4 mục` và đồng bộ vào *Kho đồ cá nhân*) và kiểm tra giao diện màn *Thêm đồ vật*.
- **Cách thử nhanh**:
  1. Đảm bảo PostgreSQL, 9Router (`http://127.0.0.1:20128/v1`) đang chạy và điền `AI_VISION_API_KEY` trong file `.env` cục bộ (không commit vào git).
  2. Chạy Backend (`backend/`), chạy Expo (`mobile/`), mở app trên Android/iOS → vào tab **Đăng tin** (hoặc **Kho đồ → Thêm đồ vật**) → chạm **Chụp ảnh** hoặc **Thư viện** trong thẻ **Tự điền từ ảnh** để trải nghiệm toàn bộ luồng.
- **File đầu ra & tài liệu bàn giao**:
  - **Tạo mới (Backend)**: [`V31__ai_listing_draft_cache.sql`](../../backend/src/main/resources/db/migration/V31__ai_listing_draft_cache.sql), [`AiListingProperties.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/AiListingProperties.java), [`AiListingDtos.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/AiListingDtos.java), [`ImageQualityAnalyzer.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/ImageQualityAnalyzer.java), [`BarcodeScannerService.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/BarcodeScannerService.java), [`CourseCatalogMatcher.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/CourseCatalogMatcher.java), [`IsbnLookupService.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/IsbnLookupService.java), [`VisionGatewayClient.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/VisionGatewayClient.java), [`OpenAiCompatibleVisionClient.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/OpenAiCompatibleVisionClient.java), [`AiListingPromptBuilder.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/AiListingPromptBuilder.java), [`AiListingDraftService.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/AiListingDraftService.java), [`AiListingDraftCacheCleanupScheduler.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/AiListingDraftCacheCleanupScheduler.java), [`AiListingController.java`](../../backend/src/main/java/com/dormtrading/catalog/ai/AiListingController.java), [`AiListingUnitTest.java`](../../backend/src/test/java/com/dormtrading/catalog/ai/AiListingUnitTest.java), [`AiListingApiIntegrationTest.java`](../../backend/src/test/java/com/dormtrading/catalog/ai/AiListingApiIntegrationTest.java).
  - **Cập nhật (Backend & cấu hình)**: [`backend/pom.xml`](../../backend/pom.xml), [`application.properties`](../../backend/src/main/resources/application.properties), [`application-test.properties`](../../backend/src/test/resources/application-test.properties), [`.env.example`](../../.env.example).
  - **Tạo mới (Mobile)**: [`mobile/src/ai/types.ts`](../../mobile/src/ai/types.ts), [`mobile/src/ai/api.ts`](../../mobile/src/ai/api.ts), [`mobile/src/components/AiPhotoAssistantCard.tsx`](../../mobile/src/components/AiPhotoAssistantCard.tsx), [`mobile/src/ai/AiPhotoAssistant.test.tsx`](../../mobile/src/ai/AiPhotoAssistant.test.tsx).
  - **Cập nhật (Mobile)**: [`ListingFormContent.tsx`](../../mobile/src/components/ListingFormContent.tsx), [`InventoryFormScreen.tsx`](../../mobile/src/screens/InventoryFormScreen.tsx), [`MediaImage.tsx`](../../mobile/src/components/MediaImage.tsx), [`ListingImageManager.tsx`](../../mobile/src/components/ListingImageManager.tsx), [`InventoryPickerSection.tsx`](../../mobile/src/components/InventoryPickerSection.tsx), [`Icon.tsx`](../../mobile/src/components/ui/Icon.tsx), [`sellerApi.ts`](../../mobile/src/listings/sellerApi.ts).
  - **Tài liệu**: [`docs/decisions/AI-01-photo-to-listing-architecture.md`](../decisions/AI-01-photo-to-listing-architecture.md), [`docs/01-architecture.md`](../01-architecture.md#tích-hợp-trợ-lý-chụp-ảnh-ai-ai-01--02012027), [`docs/02-roadmap-todo.md`](../02-roadmap-todo.md#bàn-giao-hiện-tại).
- **Phần chưa kiểm chứng / bước tiếp theo**:
  - Camera phần cứng trên điện thoại thật (giả lập MuMu kiểm chứng qua thư viện ảnh thật + mô phỏng camera ở Jest; thử chụp camera trực tiếp trên điện thoại vật lý trong `P4-02`).
  - Tại thời điểm thử live, model `oc/muse-spark-1.3-contributor-free` trả HTTP 400 từ OpenCode upstream nên hệ thống tự failover sang `oc/muse-ember-1.1-free` (miễn phí, ổn định 9–14s); giữ nguyên primary để tự phục hồi ngay khi OpenCode mở lại model này.
  - Khuyến nghị chạy `$ooad-review Rà AI-01 trước bàn giao` và chạy full `mvnw clean verify` + CI `required` trước khi merge vào `main`.
