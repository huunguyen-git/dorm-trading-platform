# Test 08/12 — Native config và cleartext

Trạng thái: đã áp dụng (08/12/2026).

## Bối cảnh

Backend dev chạy ở `http://<IP LAN>:8082/api/v1`. Từ Android 9 (API 28) trở đi cleartext HTTP bị chặn mặc định, nên app báo `CLEARTEXT communication not permitted` và mọi request đều hỏng. Cần bật `android:usesCleartextTraffic="true"` trong `AndroidManifest.xml`.

Vấn đề: `mobile/android/` là **build artifact** do `npx expo prebuild` sinh ra và đã gitignore. Sửa tay trong đó sẽ mất mỗi lần prebuild lại — trên máy thành viên khác, trên CI, hoặc khi xoá thư mục.

## Lựa chọn

Viết config plugin `mobile/plugins/withCleartextTraffic.js` dùng `withAndroidManifest` từ `expo/config-plugins`, khai báo ở `app.json` → `expo.plugins`. Plugin tiêm thuộc tính vào manifest ngay trong lúc prebuild.

## Đã cân nhắc

| Phương án | Lý do loại |
| --- | --- |
| Sửa tay `AndroidManifest.xml` | Mất sau mỗi `expo prebuild`; không tới được máy/CI khác |
| Thêm `expo-build-properties` + `usesCleartextTraffic` | Thêm dependency chỉ để bật một thuộc tính; `expo-build-properties` chưa có trong dự án |
| `expo-system-ui` | Không liên quan cleartext |
| Chuyển backend dev sang HTTPS | Không khả thi: cần chứng chỉ tin cậy trên thiết bị thật của cả nhóm |

## Hệ quả

- Cấu hình nằm ở `app.json` — file **được commit** — nên prebuild ở đâu cũng ra manifest giống nhau.
- Đã kiểm chứng hai chiều: gỡ plugin khỏi `app.json` rồi `expo prebuild --clean` → manifest **không** có cleartext; thêm lại → manifest **có** cleartext.
- `npx expo prebuild` luôn ghi đè `scripts.android`/`scripts.ios` trong `package.json` thành `expo run:android`/`expo run:ios`. Phải hoàn nguyên về `expo start --android`/`expo start --ios` sau mỗi lần prebuild.
- **Gỡ plugin khỏi `app.json`** khi backend chuyển sang HTTPS ở staging/prod, để không mở cleartext ngoài phạm vi dev.

## Liên quan

- [Quy trình đóng gói và phân phối bản mobile](../architecture/mobile-build-and-distribution.md) §2.1–2.2
- `mobile/plugins/withCleartextTraffic.js`, `mobile/app.json`
