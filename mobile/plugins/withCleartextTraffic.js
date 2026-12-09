/**
 * Cho phép HTTP không mã hoá trong AndroidManifest — **chỉ ở môi trường dev**.
 *
 * Backend dev chạy ở `http://<IP LAN>:8082/api/v1` (xem `mobile/README.md`), mà từ
 * Android 9 (API 28) trở đi cleartext bị chặn mặc định → app báo
 * `CLEARTEXT communication not permitted` và mọi request đều hỏng.
 *
 * `AndroidManifest.xml` do `npx expo prebuild` sinh ra, nên sửa tay sẽ mất mỗi lần
 * prebuild lại (máy khác, CI, xoá thư mục). Plugin này tiêm thuộc tính vào manifest
 * ngay trong lúc prebuild để cấu hình nằm ở `app.json` — thứ được commit.
 *
 * Quy tắc bật (NFR-01: APK release bắt buộc HTTPS):
 * - `EXPO_ALLOW_CLEARTEXT=true` → bật (dev chủ động, backend LAN dùng HTTP).
 * - `EXPO_ALLOW_CLEARTEXT=false` → tắt.
 * - Không đặt cờ: chỉ bật khi `EXPO_PUBLIC_API_URL` là `http://` **và** không phải CI.
 *   `mobile-release.yml` bắt buộc URL `https://` trên CI nên APK release không bao
 *   giờ chứa `usesCleartextTraffic`.
 *
 * Gỡ plugin khỏi `app.json` là xong khi backend chuyển sang HTTPS (staging/prod).
 */
const { withAndroidManifest } = require('expo/config-plugins');

function shouldAllowCleartext(env = process.env) {
  const flag = (env.EXPO_ALLOW_CLEARTEXT || '').trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;

  const apiUrl = (env.EXPO_PUBLIC_API_URL || '').trim().toLowerCase();
  const isHttpApi = apiUrl.startsWith('http://');
  const isCi = (env.CI || '').trim().toLowerCase() === 'true';
  return isHttpApi && !isCi;
}

module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (application) {
      if (shouldAllowCleartext()) {
        application.$['android:usesCleartextTraffic'] = 'true';
      } else {
        // Không kế thừa cleartext từ manifest khác (APK release/CI).
        delete application.$['android:usesCleartextTraffic'];
      }
    }
    return cfg;
  });
};

module.exports.shouldAllowCleartext = shouldAllowCleartext;
