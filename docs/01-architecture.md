# Kiến trúc mục tiêu và cách kiểm tra

Tại commit nền `4d8216a`, repo chỉ theo dõi `.gitignore` và `LICENSE`. Sơ đồ dưới đây mô tả kiến trúc mục tiêu của Phase 0. Khi một module được bàn giao, cập nhật tài liệu này bằng đường dẫn và lệnh chạy đã kiểm chứng từ bản clone mới.

```mermaid
flowchart LR
    M["mobile/ · React Native + Expo"] -->|HTTPS / JSON| B["backend/ · Spring Boot Modular Monolith"]
    A["admin-web/ · React + Vite"] -->|HTTPS / JSON| B
    B --> D[("PostgreSQL")]
    B --> F["Kho ảnh và bằng chứng"]
    B --> S["SMTP / OTP"]
    B -.->|"OpenAI-compatible Vision API (AI-01)"| V["Vision Gateway (9Router / OpenCode)"]
```

P0-02 tạo `mobile/` và `admin-web/`. P0-03 tạo `infra/` cho cấu hình dịch vụ dùng chung. `docs/` chứa quy trình, kế hoạch, spec và quyết định kỹ thuật. Theo kế hoạch kiến trúc, P0-01 dựng backend Modular Monolith. Backend dùng một Maven module, tổ chức mã theo [quyết định P0-01](decisions/P0-01-khung-backend.md). Các miền nghiệp vụ cốt lõi gồm `iam` (tài khoản và quyền), `catalog` (kho và tin), `chat` (thương lượng), `order` (giữ chỗ và bàn giao), `review` (đánh giá và uy tín), `gov` (kiểm duyệt và quản trị).

## Mốc chốt công nghệ

| Task | Công cụ theo bảng stack | Việc cần ghi nhận khi triển khai |
|---|---|---|
| P0-01 | Temurin JDK 21 LTS, Spring Boot, Maven Wrapper | Spring Boot 3.5.14 và Maven 3.9.16. Xem [POM](../backend/pom.xml) và [cấu hình wrapper](../backend/.mvn/wrapper/maven-wrapper.properties). |
| P0-02 | Node 24 LTS, npm, TypeScript, React/Vite, React Native/Expo | Đã chốt: `mobile/` dùng Expo SDK 53, React Native 0.79.5, React 19.0.0, TypeScript 5.8.3; `admin-web/` dùng React 18.3.1, Vite 6.3.5, React Router 6.30.1, Vitest. Hai app giữ `package-lock.json` kiểu 3 và script `start`/`dev`, `lint` (`tsc --noEmit`), `test`, `build`. Xem [spec P0-02](specs/P0-02.md). |
| P0-03 | PostgreSQL, Flyway, Docker Compose | PostgreSQL 16 trong Compose và Testcontainers. Giữ V1/V2, migration tiếp theo dùng V3/V4… do đầu mối điều phối; kiểm tra DB mới và nâng từ bản trước. |
| P0-04 / P0-06 | GitHub Actions trên Ubuntu do GitHub cung cấp | CI nền P0-04 được P0-06 mở rộng: `repository`, `workflow-lint`, `backend` (Temurin 21, clean verify hiện có 7 test, Surefire artifact), `admin-web` và `mobile` (Node 24, lint/test/build hoặc export Android). `required` gom đủ năm job và xuất Step Summary. Xem [spec P0-06](specs/P0-06.md) và [quyết định](decisions/P0-06-quy-uoc-va-ci.md). |

## Kiểm tra theo phần thay đổi

- **Backend** · Chạy trong `backend/` lệnh `.\mvnw.cmd clean verify` trên Windows hoặc `./mvnw clean verify` trên Ubuntu. Đối chiếu test với tiêu chí của task. Khi đã cấu hình profile integration test, ghi rõ lệnh kích hoạt và yêu cầu Docker.
- **Lịch chạy tác vụ backend** · [SchedulingConfiguration](../backend/src/main/java/com/dormtrading/SchedulingConfiguration.java) bật lịch tự động khi không có profile `test`. Trong test tích hợp, chuẩn bị dữ liệu, đồng hồ và hộp thư trước rồi gọi trực tiếp tác vụ cần kiểm tra. Cách này tránh lượt chạy đầu tiên của `@Scheduled` ngay khi Spring khởi động.
- **Mobile và web** · Từ đúng thư mục app có lockfile, chạy `npm ci`, sau đó `npm run` để xem script thật. Chạy lint, test và build tương ứng với nền tảng. Với thay đổi quyền camera hoặc URL kết nối, thử trên giả lập hoặc thiết bị theo tiêu chí task.
- **Hạ tầng và liên ứng dụng** · Tại P0-03, kiểm tra cấu hình Compose, chạy migration và thử cả hai client gọi cùng API. Tại P0-06, dùng [checklist](conventions/P0-06-checklist.md), lưu kết quả PR mẫu và xác nhận local của 5 thành viên. P4-02 nghiệm thu xuyên ứng dụng bằng Maestro và Playwright.
- **Tài liệu** · Kiểm tra mã task/UC, liên kết tương đối và `git diff --cached --check`. Nếu dự án chưa có manifest hoặc job tương ứng, ghi chính xác phép kiểm tra còn chờ.

## Chạy backend P0-01

Trỏ `JAVA_HOME` đến Temurin JDK 21. Trong [backend/](../backend/), chạy Maven Wrapper theo mục kiểm tra ở trên. Lần đầu cần kết nối Internet để tải Maven và dependency. Bộ test tự cung cấp khóa, khởi động server trên cổng ngẫu nhiên và gọi HTTP. Có thể chạy khi chưa có DB hoặc Docker.

Để chạy ứng dụng trên Windows, tạo khóa thử riêng cho phiên PowerShell rồi khởi động từ thư mục backend.

```powershell
$key = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($key)
$rng.Dispose()
$env:JWT_SECRET = [Convert]::ToBase64String($key)
.\mvnw.cmd spring-boot:run
```

Trên Ubuntu, dùng `export JWT_SECRET="$(openssl rand -base64 32)"` rồi chạy `./mvnw spring-boot:run`. Mở [health trên máy local](http://localhost:8082/api/v1/health). API trả HTTP 200 và JSON gồm `status` bằng `UP`, `service` bằng `dorm-trading-backend` và `timestamp`. Dùng `SERVER_PORT` để đổi cổng. Web Vite ở origin `http://localhost:5173` được phép gọi API. Đặt `CORS_ALLOWED_ORIGINS` thành danh sách origin phân tách bằng dấu phẩy khi chạy web ở địa chỉ khác. Client di động dùng địa chỉ backend mà thiết bị truy cập được, ví dụ `http://10.0.2.2:8082` trên Android Emulator.


## Hiện trạng xác thực P1-01 · 13/11/2026

Backend có auth API chung cho mobile/web, PostgreSQL session/challenge/outbox ở V3/V4; JWT không còn khóa fallback. Xem [hợp đồng và kiểm chứng](specs/P1-01.md), [quyết định](decisions/P1-01-hop-dong-xac-thuc.md). ApiSecurityTest nay dùng PostgreSQL Testcontainers vì kiểm quyền phải đọc phiên thật; hướng dẫn P0-01 chạy test không DB ở trên là lịch sử nền.

Mobile lưu access/refresh trong SecureStore; web access trong bộ nhớ và refresh cookie HttpOnly/Secure/SameSite=Strict. Môi trường triển khai cần HTTPS và web/API cùng site; localhost là môi trường thử, không giảm Secure cho production. CORS chỉ cho origin cụ thể, credentials=true và expose WWW-Authenticate. Health chuẩn /api/v1/health. SMTP OTP gửi qua outbox mã hóa, có retry trong hạn mã; không in OTP/token/mật khẩu vào log.

Vai trò MEMBER/MODERATOR/SENIOR_ADMIN, scope client và trạng thái tài khoản kiểm tại API. Các API quản trị mới dùng /admin/** hoặc /admin/senior/** đúng quyền; prefix này thay quy tắc ADMIN nền. Điểm100 và kích hoạt hồ sơ còn do P1-02; quyền tài khoản khóa chi tiết còn P1-05.

## Đóng gói Docker & luồng CD demo · 26/11/2026

- **Đóng gói image:** [`backend/Dockerfile`](../backend/Dockerfile) (multi-stage Temurin JDK 21 → JRE 21 Alpine non-root, `/app/data/uploads`, healthcheck `/api/v1/health`) và [`admin-web/Dockerfile`](../admin-web/Dockerfile) + [`admin-web/nginx.conf`](../admin-web/nginx.conf) (Node 24 build với `VITE_API_URL=/api/v1` → Nginx 1.27 Alpine phục vụ SPA và reverse-proxy `/api/` tới `http://backend:8082` kèm `resolver 127.0.0.11`). `mobile/` là ứng dụng Expo client nên không đóng gói Docker server image.
- **Workflow CD:** [`.github/workflows/cd.yml`](../.github/workflows/cd.yml) tự chạy sau khi workflow `CI` thành công trên `main` (hoặc kích hoạt tay qua `workflow_dispatch`), build song song 2 image với Buildx GHA cache và push `:latest` + `:sha-<7>` lên Docker Hub bằng `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN`.
- **Gói triển khai độc lập:** Thư mục [`infra/demo/`](../infra/demo/README.md) gồm `docker-compose.demo.yml` (5 dịch vụ `postgres`, `maildev`, `minio`, `backend`, `admin-web` cùng tùy chọn `--profile auto-cd` Watchtower), `.env.demo.example` và `init-db.sql`, có thể sao chép tách biệt khỏi mã nguồn để chạy `docker compose -f docker-compose.demo.yml pull && docker compose -f docker-compose.demo.yml up -d` và rollback qua `IMAGE_TAG`.


### Cập nhật xác thực · 17/11/2026

P1-01 dùng mật khẩu 8–128 code point NFC; change trả 204 và thu hồi mọi phiên. Sau ghép P1-05 ngày24/11, BI_KHOA có phiên hạn chế trên mobile, không được sửa hồ sơ/đổi mật khẩu; web từ chối đăng nhập. VO_HIEU_HOA bị từ chối. Reset kiểm email đã xác minh và tài khoản còn hiệu lực tại từng bước. HTTP 429 có retryAfter/Retry-After; CORS expose header thời gian chờ. P1-01 không thêm migration; giữ V5 của P1-04/P1-05 trên main. Xem [quyết định](decisions/P1-01-cap-nhat-constraint.md) và [spec](specs/P1-01.md).

## Tích hợp Trợ lý Chụp ảnh AI (AI-01) · 02/01/2027

- **Module backend (`com.dormtrading.catalog.ai`)**: Endpoint `POST /api/v1/listings/ai-draft` (`ROLE_MEMBER`, trạng thái `HOAT_DONG`) thực thi pipeline lai 4 tầng gồm kiểm quyền sở hữu media nội bộ & chống SSRF (`NFR-01`), giải mã ảnh subsampled giới hạn bộ nhớ (`<= 1600px`) + đánh giá chất lượng ảnh Laplacian/luminance + quét mã vạch ISBN-13/EAN-13 bằng ZXing (`3.5.3`) + tra cứu danh mục môn học UIT/ĐHQG-HCM và ISBN có TTL cache, gọi Vision Gateway tương thích OpenAI qua HTTP/1.1 với chuỗi primary/fallback + cooldown chọn lọc & giới hạn tổng thời gian (`55s`), và lưu đệm kết quả theo chủ sở hữu tại bảng `ai_listing_draft_cache` (`V31__ai_listing_draft_cache.sql`) kèm lịch dọn tự động (`AiListingDraftCacheCleanupScheduler`).
- **Cấu hình môi trường**: Điều khiển qua nhóm biến `AI_LISTING_ENABLED`, `AI_VISION_BASE_URL`, `AI_VISION_API_KEY`, `AI_VISION_MODEL`, `AI_VISION_FALLBACK_MODELS`, `AI_ISBN_LOOKUP_ENABLED` (khai báo mẫu trong [`.env.example`](../.env.example), không lưu key thật trong git). Khi thiếu key hoặc gateway bận, API trả `503 AI_SERVICE_UNAVAILABLE` và người bán vẫn đăng tin thủ công bình thường.
- **Mobile**: Component `AiPhotoAssistantCard` tích hợp vào `ListingFormContent` (`CreateListingScreen`, `EditListingScreen`) và `InventoryFormScreen`, dùng `MediaImage` để hiển thị ảnh riêng tư có xác thực trên Android Expo Go. Xem [spec AI-01](specs/AI-01-photo-to-listing.md) và [quyết định kỹ thuật](decisions/AI-01-photo-to-listing-architecture.md).
