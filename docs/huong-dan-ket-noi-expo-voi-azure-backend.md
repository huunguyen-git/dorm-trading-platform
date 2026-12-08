# Hướng dẫn kết nối Expo Mobile với Backend trên Azure

Tài liệu này hướng dẫn các thành viên Nhóm 14 chạy ứng dụng di động `mobile/` (**Expo SDK 58** · Expo Go / Emulator / Simulator) kết nối trực tiếp tới **Backend Spring Boot đang host trên Azure Container Apps**, không cần tự bật Docker, PostgreSQL, Maildev hay Java trên máy cá nhân.

Liên quan: [Hướng dẫn chạy toàn bộ local iOS & Android](huong-dan-trai-nghiem-mobile-ios-android.md) · [Quy trình đóng gói và phân phối mobile](architecture/mobile-build-and-distribution.md).

---

## 1. Thông tin Backend Azure dùng chung

| Mục | Giá trị |
| --- | --- |
| **API Base URL (`EXPO_PUBLIC_API_URL`)** | `https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1` |
| **Health Check** | `https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1/health` |
| **Database** | Azure Database for PostgreSQL 16 (dùng chung cho cả nhóm) |
| **Email OTP** | Gửi thẳng tới **bất kỳ email thật nào** (Gmail, `@gm.uit.edu.vn`, `@ms.uit.edu.vn`, Outlook…) |

```mermaid
flowchart LR
    subgraph Devices["Điện thoại / Máy giả lập (iOS & Android)"]
        EXPO["Expo Go / Emulator / Simulator"]
    end

    subgraph DevPC["Máy tính chạy Expo"]
        METRO["Expo Metro Bundler<br/>(chỉ tải JS bundle)"]
    end

    subgraph Azure["Azure Cloud (East Asia)"]
        API["dorm-backend<br/>HTTPS /api/v1"]
        PG[("Azure PostgreSQL 16<br/>dorm_trading")]
        SMTP["Gmail SMTP<br/>(Gửi OTP thật)"]
    end

    EXPO -->|"Tải code JS"| METRO
    EXPO -->|"Gọi REST API + Ảnh (HTTPS)"| API
    API --> PG
    API --> SMTP
```

> **Ưu điểm so với chạy local:**
> - **Không cần** cài JDK 21, Maven, Docker Desktop hay PostgreSQL.
> - **Một URL duy nhất** dùng cho mọi thiết bị (iPhone thật, Android thật, Android Emulator, iOS Simulator) — không cần đổi `localhost`, `10.0.2.2` hay IP LAN.
> - **Cả nhóm test chéo thời gian thực trên cùng dữ liệu** dù đang ở khác phòng/khác mạng Wi-Fi/4G.

---

## 2. Bước 1 — Kiểm tra Backend Azure đang sẵn sàng

Mở trình duyệt (trên máy tính hoặc điện thoại) truy cập:

```text
https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1/health
```

Kết quả đạt yêu cầu (HTTP `200`):

```json
{"status":"UP","service":"dorm-trading-backend","timestamp":"...","database":"CONNECTED"}
```

> **Lưu ý khi tiết kiệm credit (`Min replicas = 0`):** Nếu backend đang ở chế độ ngủ, lần mở đầu tiên có thể chờ **15–30 giây** (hoặc báo `503` 1 nhịp) để container khởi động lại — chỉ cần tải lại trang (`F5`) là thấy `"status":"UP"`.

---

## 3. Bước 2 — Cài đặt & cấu hình `mobile/.env`

> Luôn đứng bên trong thư mục **`mobile/`** khi chạy lệnh `npm` / `expo` (thư mục gốc của repo không có `package.json`).

1. Mở terminal và vào thư mục `mobile/`:
   ```bash
   cd mobile
   npm ci
   ```
   *(Nếu Windows PowerShell báo chặn script `npm.ps1`, thay `npm` bằng `npm.cmd` và `npx` bằng `cmd /c npx`.)*

2. Tạo file `mobile/.env` (nếu chưa có) và đặt nội dung:
   ```env
   EXPO_PUBLIC_API_URL=https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1
   ```
   - **Không commit** file `mobile/.env` lên Git (file đã nằm trong `mobile/.gitignore`).
   - **Mỗi lần sửa `mobile/.env`**, bắt buộc khởi động lại Expo có cờ `--clear` để Metro nhúng lại URL mới.

---

## 4. Bước 3 — Khởi chạy Expo & mở trên điện thoại

### 4.1 Đăng nhập tài khoản Expo (chỉ cần làm 1 lần)
- Cài **Expo Go** (hỗ trợ **Expo SDK 58**) trên iPhone (App Store) hoặc Android (Play Store / [expo.dev/go](https://expo.dev/go)), sau đó **Sign In** bằng tài khoản Expo của bạn.
- Trên máy tính (bên trong thư mục `mobile/`), đăng nhập cùng tài khoản Expo đó:
  ```bash
  npx expo login        # PowerShell nếu bị chặn: cmd /c npx expo login
  npx expo whoami
  ```

### 4.2 Chọn 1 trong 3 cách chạy phù hợp

#### Cách A — Chế độ Tunnel *(Khuyên dùng khi Wi-Fi KTX/trường chặn LAN hoặc điện thoại dùng 4G)*
Không cần điện thoại và laptop chung mạng Wi-Fi:
```bash
# macOS / Linux / Git Bash
npm run start:tunnel

# Windows PowerShell
npm.cmd run start:tunnel
```
- **iPhone:** Mở ứng dụng **Camera** quét mã QR → chạm **"Open in Expo Go"**.
- **Android:** Mở **Expo Go** → chạm **Scan QR code** quét mã QR.

#### Cách B — Chế độ LAN *(Nhanh hơn khi điện thoại & laptop chung Wi-Fi / Hotspot)*
- **Windows PowerShell** *(chỉ định rõ IP Wi-Fi thật để tránh Expo lấy nhầm card ảo WSL/Docker `172.x`)*:
  ```powershell
  Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -notmatch 'vEthernet|Loopback' } | Select-Object InterfaceAlias, IPAddress
  $env:REACT_NATIVE_PACKAGER_HOSTNAME = "<IP_WIFI_CUA_BAN>"
  npm.cmd run start:lan
  ```
- **macOS / Linux:**
  ```bash
  REACT_NATIVE_PACKAGER_HOSTNAME="<IP_WIFI_CUA_BAN>" npm run start:lan
  ```

#### Cách C — Máy giả lập (Android Emulator / iOS Simulator)
Giữ nguyên `EXPO_PUBLIC_API_URL` là link Azure HTTPS trong `mobile/.env`, rồi chạy:
```bash
npm run android   # Android Studio Emulator (PowerShell: npm.cmd run android)
npm run ios       # iOS Simulator trên macOS
```

---

## 5. Tài khoản & dữ liệu mẫu dùng thử ngay

Backend Azure đã bật sẵn seeder (`SPRING_PROFILES_ACTIVE=demo`, `APP_DEMO_SEED_ENABLED=true`) cùng 6 tin đăng công khai mẫu lưu tại [`scripts/demo-listings-data.json`](../scripts/demo-listings-data.json).

### 5.1 Bộ tài khoản mẫu *(mật khẩu chung: `DormDemo!2026`)*

| Vai trò | Email | Mục đích test |
| --- | --- | --- |
| **Người bán (Mobile)** | `an.seller@gm.uit.edu.vn` | Có sẵn **6 giao dịch KTX UIT mẫu** (đang giao, chờ OTP, hủy, tranh chấp, hoàn tất) + mua/chat trên các tin công khai |
| **Người mua (Mobile)** | `binh.buyer@gm.uit.edu.vn` | Có sẵn **6 giao dịch mua** + **3 tin công khai** + còn trống hạn mức đăng thêm tin mới |
| **Kiểm duyệt viên (Admin Web + Mobile)** | `mod.demo@gm.uit.edu.vn` | Đăng nhập **Admin Web** (`KIEM_DUYET_VIEN`) + có **3 tin công khai** |

### 5.2 Kết nối nhanh Admin Web (Vite) với Backend Azure
1. Tạo file `admin-web/.env` *(đã nằm trong `.gitignore`)*:
   ```env
   VITE_API_URL=https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1
   ```
2. Chạy tại thư mục `admin-web/`:
   ```bash
   cd admin-web
   npm ci
   npm run dev        # Windows PowerShell: npm.cmd run dev
   ```
3. Mở `http://localhost:5173` và đăng nhập bằng `mod.demo@gm.uit.edu.vn` / `DormDemo!2026`.
   *(Lưu ý: do cookie refresh `dorm_refresh` đặt `SameSite=Strict`, khi chạy Admin Web ở `localhost:5173` gọi chéo sang `azurecontainerapps.io`, đăng nhập và thao tác hoạt động bình thường nhưng bấm `F5` reload sẽ cần đăng nhập lại.)*

### 5.3 Lưu ý về Email OTP & dữ liệu dùng chung
1. **Nhận mã OTP qua email thật:**
   - Khi đăng ký tài khoản mới (`UC-01`) hoặc quên mật khẩu (`UC-04`), nhập **bất kỳ email thật nào** bạn truy cập được.
   - Nếu không thấy thư trong Hộp thư đến sau ~10 giây, kiểm tra mục **Thư rác (Spam)** hoặc tab **Quảng cáo/Cập nhật**.
2. **Dữ liệu dùng chung:**
   - Tất cả tài khoản, đồ vật, tin đăng, tin nhắn và đơn hàng đều lưu vĩnh viễn trên Azure PostgreSQL — hạn chế xóa dữ liệu test của thành viên khác nếu chưa trao đổi.

---

## 6. Khôi phục dữ liệu & ảnh mẫu sau khi deploy / restart backend

Do `dorm-backend` đang chạy trên **Azure Container Apps Express** (không hỗ trợ mount Azure Files):
- **Database (PostgreSQL):** Toàn bộ tài khoản, tin đăng (chữ/giá), đơn hàng, tin nhắn **KHÔNG BAO GIỜ MẤT** khi redeploy/restart backend.
- **File ảnh upload (`/app/data/uploads`):** Chỉ mất khi **chính container `dorm-backend` restart hoặc deploy bản image mới** *(sửa code Mobile/Expo hay Admin Web không ảnh hưởng gì)*.

### Cách khôi phục trong 10 giây (chỉ 1 lệnh)

Đứng tại **thư mục gốc của repo**, chạy:

```bash
node scripts/seed-azure-demo.mjs
```

Script [`scripts/seed-azure-demo.mjs`](../scripts/seed-azure-demo.mjs) đọc dữ liệu từ [`scripts/demo-listings-data.json`](../scripts/demo-listings-data.json) và tự động xử lý cả 2 tình huống:
1. **Nếu tin mẫu đã có trong DB nhưng ảnh cũ bị mất (`404` sau redeploy/restart):** tự động upload lại ảnh PNG mới và cập nhật (`PUT /api/v1/listings/{id}`) vào đúng tin cũ — **không tạo trùng tin**.
2. **Nếu DB hoàn toàn mới (chưa có 6 tin mẫu):** tự động tạo kho đồ vật và đăng mới đủ 6 tin `CONG_KHAI`.
3. **Nếu ảnh vẫn còn sống (`200 OK`):** bỏ qua an toàn.

*(Tùy chọn mở rộng: dùng `node scripts/seed-azure-demo.mjs --force-reupload` để ép upload lại ảnh cho toàn bộ 6 tin mẫu, hoặc truyền `API_BASE_URL=http://localhost:8082/api/v1` để chạy cho backend local. Muốn thêm/sửa tin mẫu, chỉ cần chỉnh file [`scripts/demo-listings-data.json`](../scripts/demo-listings-data.json).)*

---

## 7. Xử lý sự cố thường gặp

| Triệu chứng | Nguyên nhân | Cách xử lý |
| --- | --- | --- |
| App vẫn báo lỗi kết nối tới `localhost:8082` hoặc IP cũ | Metro đang giữ cache biến môi trường cũ | Dừng Expo (`Ctrl + C`), kiểm tra lại `mobile/.env` rồi chạy lại với cờ `--clear` (`npm run start:tunnel` hoặc `npm run start:lan`). |
| Mở link `/api/v1/health` thấy `503 App replicas are not ready` | Backend vừa ngủ dậy (`Min replicas = 0`) hoặc vừa restart | Chờ 20–30 giây rồi thử lại. Nếu vẫn `503` quá 2 phút, báo người quản trị Azure kiểm tra `Monitoring → Log stream`. |
| Quét QR bằng LAN bị xoay mãi / timeout | Wi-Fi KTX/trường bật *AP Isolation* hoặc Windows lấy nhầm IP ảo WSL/Docker | Chuyển sang dùng `npm run start:tunnel`, hoặc gán `REACT_NATIVE_PACKAGER_HOSTNAME` đúng IP Wi-Fi thật. |
| Không nhận được email OTP | Mail vào mục Spam, hoặc gửi quá giới hạn rate limit OTP | Kiểm tra thư mục **Spam**; đợi 60 giây trước khi bấm gửi lại OTP. |
| Windows báo `npm.ps1 cannot be loaded` | Chính sách ExecutionPolicy của PowerShell | Dùng `npm.cmd` và `cmd /c npx ...`, hoặc chạy `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |

---

## 8. Ghi chú nhanh cho người quản trị Azure (khi cập nhật backend hoặc demo)

- **Cập nhật code backend mới sau khi merge vào `main`:**
  1. Đợi GitHub Actions **`CI`** và **`CD`** chạy xanh (đẩy bản mới lên `nguyen6373/dorm-trading-backend:latest`).
  2. Trên Azure Portal → `rg-dorm-trading` → `dorm-backend` → **App → Revisions and replicas** → **`+ Create new revision`** → **`Create`** để kéo image `:latest` mới về.
  3. Sau khi container mới lên `UP`, chạy **`node scripts/seed-azure-demo.mjs`** từ máy bất kỳ để khôi phục ngay toàn bộ ảnh cho 6 tin mẫu (nếu cần).
- **Đảm bảo biến Seeder vẫn đang bật trên `dorm-backend`:** `SPRING_PROFILES_ACTIVE=demo` và `APP_DEMO_SEED_ENABLED=true` *(để tự giữ 3 tài khoản mẫu + 6 giao dịch mẫu và ảnh bàn giao mẫu sau mỗi lần khởi động)*.
- **Tiết kiệm $100 credit Azure for Students:**
  - Ngày thường không demo: vào `dorm-backend` → **App → Scale** đặt **`Min replicas = 0`**, **`Max replicas = 1`**.
  - Trước buổi demo/chấm bài 10 phút: kéo lại **`Min replicas = 1`**, **`Max replicas = 1`** để loại bỏ độ trễ khởi động nguội (cold start), rồi chạy lại `node scripts/seed-azure-demo.mjs` một lần để chắc chắn 100% ảnh mẫu đang `200 OK`.
