# Quy trình đóng gói và phân phối bản mobile

Trạng thái: khởi tạo Phase 0 (P0-05), đồng bộ P0-06 ngày 08/11/2026; nâng cấp lên **Expo SDK 58** ngày 25/11/2026 ([quyết định kỹ thuật](../decisions/P2-mobile-expo-sdk-58.md)) để tương thích trực tiếp với Expo Go trên iOS App Store và Google Play. Tài khoản ký và đóng gói phát hành thuộc P4-01. Các mục đánh dấu **[chờ chốt]** chưa phải quyết định.

## 1. Mục tiêu

- Mọi thành viên chạy được app trên giả lập hoặc thiết bị thật kết nối backend local (P0-06).
- CI kiểm tra được app không gãy ở mỗi PR mà không cần ký.
- Có bản cài Android nội bộ cho nghiệm thu và bảo vệ đồ án, không cần đưa lên cửa hàng.

## 2. Ba loại bản

| Loại | Dùng khi | Cách tạo | Ký |
| --- | --- | --- | --- |
| Phát triển (Expo Go hoặc development build) | Hằng ngày, Phase 0–3 | `npx expo start`, quét QR hoặc mở trên giả lập | Không |
| Kiểm tra CI | Mỗi PR | Node 24, `npm ci`, `npm run lint`, `npm test`, `npm run build` (export Android). Chưa chạy prebuild/Gradle; bundle đạt chưa chứng minh cấu hình native hoặc UI trên thiết bị | Không |
| Phát hành nội bộ (APK) | Nghiệm thu, demo, Phase 4 | Workflow [`.github/workflows/mobile-release.yml`](../../.github/workflows/mobile-release.yml) trên GitHub Actions (`ubuntu-latest`): `expo prebuild --platform android --clean --no-install` rồi `./gradlew assembleRelease`, tự ký bằng keystore từ GitHub Secrets và đăng lên GitHub Releases | Keystore của nhóm |

iOS: chỉ chạy trên giả lập và Expo Go; không làm bản cài iOS vì cần tài khoản Apple Developer trả phí **[chờ chốt nếu nhóm có tài khoản]**.

### 2.1 Giới hạn của việc kiểm thử bằng Expo Go

Expo Go là **vỏ host riêng** của Expo, không dùng manifest của app. Vì vậy một số lỗi **không thể tái hiện** trong Expo Go dù mã nguồn đã sửa:

| Nhóm lỗi | Vì sao Expo Go không phủ |
| --- | --- |
| Bàn phím che ô nhập (edge-to-edge) | Manifest của Expo Go đã bật `edgeToEdgeEnabled` sẵn, còn bản app tự build thì phụ thuộc cấu hình của chính app → hành vi `KeyboardAvoidingView` khác nhau |
| Crash khi gọi API native lúc mount | Thời điểm mount Fabric/native module trong vỏ Expo Go khác bản release, nên lỗi chỉ lộ ra trên APK |

Quy ước: **mọi lỗi thuộc hai nhóm trên phải được nghiệm thu trên APK release**, không nhận kết quả "chạy Expo Go thấy ổn". Trước khi tạo APK release phải chạy `npx expo prebuild --platform android` — lệnh này **sinh lại** thư mục `android/` từ `app.json`, nên mọi chỉnh tay trong `android/` sẽ mất.

### 2.2 Cấu hình native phải nằm trong `app.json`

`android/` và `ios/` là build artifact (đã gitignore). Muốn thêm thuộc tính vào `AndroidManifest.xml` thì viết **config plugin** trong `mobile/plugins/` và khai báo ở `app.json` → `expo.plugins`, để `expo prebuild` tiêm lại mỗi lần chạy (máy khác, CI, xoá thư mục).

Ví dụ đang dùng: `./plugins/withCleartextTraffic` bật `android:usesCleartextTraffic="true"`, cần cho backend dev chạy HTTP (`http://<IP LAN>:8082`). Android 9+ chặn cleartext mặc định, thiếu cờ này thì mọi request báo `CLEARTEXT communication not permitted`. **Gỡ plugin khỏi `app.json` khi backend chuyển sang HTTPS** ở staging/prod.

## 3. Cấu hình môi trường API

App đọc địa chỉ backend từ biến `EXPO_PUBLIC_API_URL` (Expo chỉ nhúng biến có tiền tố `EXPO_PUBLIC_`). Không hard-code địa chỉ trong mã.

| Môi trường | Giá trị | Ghi chú |
| --- | --- | --- |
| Giả lập Android chuẩn | `http://10.0.2.2:8082/api/v1` | Địa chỉ máy chủ nhìn từ Android Emulator; LDPlayer dùng IP LAN |
| Giả lập iOS | `http://localhost:8082/api/v1` | Chạy trên máy hỗ trợ iOS Simulator |
| Thiết bị thật / LDPlayer | `http://<IP LAN máy dev>:8082/api/v1` | Cùng mạng; kiểm tra đường mạng và cổng backend trước khi mở app |
| Staging / Prod | `https://api.<domain>/api/v1` | Bắt buộc HTTPS; cấu hình trong hồ sơ phát hành |

File `mobile/.env.example` liệt kê biến; `.env` không commit. Với thiết bị thật, P0-03 cung cấp hướng dẫn mở cổng/firewall.

## 4. Phiên bản và đặt tên

- `version` trong `app.json` theo SemVer, trùng tag Git `mobile-v<version>`.
- `android.versionCode` tăng tự động bằng số lần chạy workflow (`github.run_number`), không sửa tay.
- Tên file bản cài: `dorm-trading-<version>-<versionCode>.apk`.

## 5. Ký và bí mật

- Keystore Android do một người tạo một lần, lưu dưới dạng base64 trong GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`). Địa chỉ backend HTTPS cho bản phát hành lưu tại GitHub Repository Variable `EXPO_PUBLIC_API_URL` (hoặc truyền tay qua input `api_url` khi chạy `workflow_dispatch`). Không commit keystore hay mật khẩu; mất keystore là không cập nhật được app đã cài, nên lưu bản sao ngoài GitHub cho trưởng nhóm.
- **Thông báo đẩy (Push Notifications) trên APK phát hành:** Plugin `./plugins/withAndroidNotificationConfig` trong `mobile/app.json` tự động cấu hình quyền Android (`POST_NOTIFICATIONS`, `VIBRATE`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`) và đặt kênh mặc định `orders` (`com.google.firebase.messaging.default_notification_channel_id`). Khi app đang mở/quay lại tiền cảnh, mobile tự đồng bộ mỗi 6 giây qua `/api/v1/notifications/summary` để bắn thông báo hệ thống + banner nổi tức thời cho cả đơn hàng và tin nhắn chat. Để nhận push từ xa qua FCM ngay cả khi tắt hẳn APK trên thiết bị thật, cấu hình thêm GitHub Secret `GOOGLE_SERVICES_JSON_BASE64` (nội dung base64 của `google-services.json` theo package `com.dormtrading.app`), GitHub Variable `EXPO_PUBLIC_EAS_PROJECT_ID` (UUID project EAS) và tùy chọn `EXPO_ACCESS_TOKEN` trên backend (`app.notifications.expo-access-token`); workflow `mobile-release.yml` tự giải mã `google-services.json` và gắn `extra.eas.projectId` trước bước `expo prebuild` rồi xóa sạch tệp tạm sau build.
- App không chứa secret nào khác: không khóa API, không chuỗi kết nối. Token người dùng lưu bằng Expo SecureStore ([ADR-003](adr/ADR-003-jwt-rbac-role-boundaries.md)). P4-04 kiểm tra lại bằng cách giải nén APK và tìm chuỗi nhạy cảm.

## 6. Luồng phát hành nội bộ

```mermaid
flowchart LR
    A[Tag mobile-vX.Y.Z trên main] --> B[Workflow mobile-release<br/>chạy thủ công hoặc theo tag]
    B --> C[npm ci, lint, test]
    C --> D[expo prebuild --platform android]
    D --> E[gradlew assembleRelease<br/>ký bằng keystore từ Secrets]
    E --> F[Tải APK lên GitHub Release<br/>kèm SHA-256 và changelog]
    F --> G[Cài trên thiết bị thật,<br/>kiểm tra kết nối API staging]
```

Điều kiện phát hành: CI xanh trên `main`, bản APK cài được trên ít nhất hai thiết bị thật của nhóm và chạy được luồng đăng nhập + tìm kiếm với API staging.

## 7. Phân phối và cài đặt

- Tải APK từ trang Release của repo; kiểm tra SHA-256 trước khi cài.
- Android yêu cầu bật cài từ nguồn không xác định cho trình duyệt hoặc ứng dụng tệp.
- Cập nhật bản mới: cài đè, cùng chữ ký nên giữ dữ liệu; không dùng OTA update của Expo trong phạm vi đồ án để tránh lệch bản demo.

## 8. Liên quan

- [Kiến trúc tổng thể](README.md), [C4 mức 2](c4/c4-level2-container.md)
- Nhiệm vụ: P0-02 khởi tạo app và chốt SDK; P0-03 cấu hình API URL cho giả lập/thiết bị thật; P0-04 job CI mobile; P4-01 đóng gói phát hành; P4-04 kiểm tra bảo mật mobile.
