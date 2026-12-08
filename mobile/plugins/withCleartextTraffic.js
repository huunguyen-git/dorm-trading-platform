/**
 * Cho phép HTTP không mã hoá trong AndroidManifest.
 *
 * Backend dev chạy ở `http://<IP LAN>:8082/api/v1` (xem `mobile/README.md`), mà từ
 * Android 9 (API 28) trở đi cleartext bị chặn mặc định → app báo
 * `CLEARTEXT communication not permitted` và mọi request đều hỏng.
 *
 * `AndroidManifest.xml` do `npx expo prebuild` sinh ra, nên sửa tay sẽ mất mỗi lần
 * prebuild lại (máy khác, CI, xoá thư mục). Plugin này tiêm thuộc tính vào manifest
 * ngay trong lúc prebuild để cấu hình nằm ở `app.json` — thứ được commit.
 *
 * Gỡ plugin khỏi `app.json` là xong khi backend chuyển sang HTTPS (staging/prod).
 */
const { withAndroidManifest } = require('expo/config-plugins');

module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (application) {
      application.$['android:usesCleartextTraffic'] = 'true';
    }
    return cfg;
  });
};
