# Đợt 1 sau tổng rà soát UniPass

| Phân công | Nội dung |
|---|---|
| Mốc | [Đợt 1 trong báo cáo 12/12](../ra-soat-san-thuong-mai-2026-12-12.md#lộ-trình-đầu-tư-đề-xuất) |
| Phạm vi | Backend, mobile và admin-web trên nhánh sửa từ mốc rà soát `e7b56c2` |
| Người tiếp nhận | Nguyễn Bảo Việt theo phân công kỹ thuật P1-02. Kiểm duyệt viên trực nhận hàng đợi hồ sơ theo UC-02. |

## Phạm vi và hợp đồng

- `POST /api/v1/notifications/push-token` nhận `{ "token": "ExpoPushToken[…]", "platform": "android" }` và trả `{ "registered": true }` sau khi ghi liên kết với phiên mobile đang hiệu lực. Phiên mobile thiếu quyền thành viên hoặc phiên admin-web nhận 403. Token đăng nhập hết hiệu lực trả 401 và mã Expo sai định dạng trả 400. `DELETE /api/v1/notifications/push-token?token=…` chỉ gỡ liên kết của phiên gọi. `POST /api/v1/auth/logout` thu hồi phiên và gỡ liên kết trong cùng giao dịch.
- Nếu việc đăng ký gặp lỗi tạm thời, mobile thử lại khi app trở về tiền cảnh hoặc trong nhịp 25 giây ở tiền cảnh. App lưu lần hỏi cấp quyền theo bản cài đặt và kiểm tra thay đổi quyền từ cài đặt hệ điều hành khi trở lại tiền cảnh. Push chỉ hiện nội dung chung trên khay hệ thống. Chi tiết chat và đơn nằm trong app, sau khi xác thực đúng phiên.
- Bản đồ dùng Leaflet 1.9.4 với kiểm tra toàn vẹn của tài nguyên. Nhãn đi qua JSON và được gán bằng `textContent`. WebView giới hạn trang điều hướng và nguồn thông điệp, còn nút mở bản đồ bên ngoài tiếp tục dùng điều hướng của mobile. [Leaflet 1.9.4](https://leafletjs.com/examples-v1/quick-start/) · [Hợp đồng WebView](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md#source)
- Tìm kiếm từ khóa so khớp tiếng Việt theo Unicode NFD, quy đổi Đ/đ và giữ nguyên văn bản trả về. Với thứ tự mặc định, mã môn khớp toàn bộ đứng trước tiêu đề khớp toàn bộ, rồi mới sắp theo thời điểm đăng và ID. Các lựa chọn theo giá và khoảng cách giữ cách sắp xếp hiện hành. [Hàm chuỗi PostgreSQL 16](https://www.postgresql.org/docs/16/functions-string.html)
- Web quản trị khởi tạo trạng thái tải theo endpoint. Hàng đợi hồ sơ hiện lỗi hoặc kết quả của lần tải hiện tại. Web lấy 21 hồ sơ để xác định có trang sau và hiển thị tối đa 20 hồ sơ.

## Tiêu chí nghiệm thu

| UC và actor | Điều khoản | Tình huống và kết quả mong đợi |
|---|---|---|
| [UC-08](../use-cases/UC-08.md), [UC-21](../use-cases/UC-21.md), [UC-22](../use-cases/UC-22.md) · thành viên | FR-07, FR-08, NFR-01 và [hợp đồng phiên P1-01](../decisions/P1-01-hop-dong-xac-thuc.md) | Hai thiết bị cùng tài khoản nhận thông báo. Đăng xuất máy A, máy B vẫn nhận. Đổi tài khoản trên A, liên kết chuyển sang phiên mới. Khi đăng ký mất mạng, thử lại sau khi có kết nối. Nếu từ chối quyền, app tôn trọng lựa chọn. |
| [UC-19](../use-cases/UC-19.md), [UC-20](../use-cases/UC-20.md) · người xem tin | FR-06, NFR-01 | Nhãn tiếng Việt và ký tự HTML hiện nguyên văn. Bản đồ chỉ gửi tọa độ hợp lệ khi chọn điểm và mã khu nằm trong danh sách đã hiển thị. |
| [UC-19](../use-cases/UC-19.md) · người tìm tin | FR-06 | `Quạt bàn`, `quat ban` và chuỗi Unicode tách dấu trả cùng tin. Từ khóa `đồ` khớp `do`. Mã môn `SE100` khớp chính xác được ưu tiên trong thứ tự mặc định. |
| [UC-02](../use-cases/UC-02.md) · kiểm duyệt viên | FR-01, NFR-01 | Sau lỗi 503, hàng đợi báo lỗi rồi hiện kết quả khi tải lại. Phân trang đúng với 0, 20, 21 hồ sơ. Trang quản trị chuyển từ API lỗi sang API có dữ liệu hiển thị đúng kết quả mới. |
| [UC-22](../use-cases/UC-22.md) đến [UC-27](../use-cases/UC-27.md) · người mua và người bán | FR-08, FR-09 | Hoàn thành một giao dịch trên hai thiết bị thật qua giữ chỗ, lịch hẹn, ảnh bàn giao và OTP. |

## Trực hàng đợi và định nghĩa sự kiện

- Kiểm duyệt viên trực xử lý hàng đợi hồ sơ trong web theo UC-02. Khi web báo lỗi dịch vụ, kiểm duyệt viên tải lại và chuyển lỗi kéo dài cho đầu mối kỹ thuật P1-02 là Nguyễn Bảo Việt theo phân công hiện có. Nhóm cần xác nhận người trực cho từng ca thí điểm. [Phân công P1-02](P1-02.md)
- Đếm sự kiện sau khi giao dịch dữ liệu đã ghi thành công. Định danh chống trùng là mã giao dịch và loại sự kiện cho các mốc chỉ xảy ra một lần. Thời điểm lấy từ backend. Tách dữ liệu demo khỏi báo cáo và bỏ nội dung chat, OTP, ảnh bằng chứng khỏi dữ liệu sự kiện.

| Sự kiện đề xuất cho đợt 2 | Điều kiện ghi |
|---|---|
| Tạo yêu cầu giữ chỗ | Tạo giao dịch mới ở `YEU_CAU`. |
| Chấp nhận giữ chỗ | Người bán chuyển giao dịch sang `GIU_CHO` và đã giữ đủ đồ vật. |
| Báo đã giao | Người bán nộp đủ ảnh và giao dịch chuyển sang `CHO_XAC_NHAN`. |
| Hoàn tất | Giao dịch sang `HOAN_TAT`. Ghi riêng phương thức xác nhận bằng OTP hoặc quyết định của kiểm duyệt viên. Dùng `thoi_diem_hoan_tat` và tuần theo giờ Việt Nam để đếm. |
| Hủy | Giao dịch sang `HUY`. Ghi giai đoạn hủy và loại tác nhân thực hiện. |

## Nghiệm thu trên hai điện thoại

1. Cài bản thử kết nối cùng backend đã chạy V25 và V26. Đăng nhập cùng một thành viên trên hai máy và cấp quyền thông báo. Dùng tài khoản thử khác gửi tin nhắn. Kiểm tra cả hai máy nhận thông báo chung và mở đúng hội thoại.
2. Đăng xuất máy thứ nhất. Gửi thêm tin khi cả hai app ở nền. Máy thứ hai tiếp tục nhận push. Đăng nhập tài khoản khác trên máy thứ nhất và kiểm tra liên kết mới, gồm cả khi đóng rồi mở lại app.
3. Chặn tạm API đăng ký push của một phiên đang mở hoặc ngắt mạng ngay lúc đăng ký. Mở lại kết nối, đợi một nhịp ở tiền cảnh, kiểm tra thiết bị đăng ký thành công và nhận thông báo thử. Thử lại trên một bản cài đã từ chối quyền để xác nhận app tôn trọng lựa chọn.
4. Dùng hai tài khoản người mua và người bán tìm tin bằng từ khóa không dấu, xem nhãn có các ký tự `<`, `>` và dấu nháy. Thực hiện yêu cầu giữ chỗ, xác nhận lịch, báo đã giao kèm ảnh và nhập OTP của người bán trên máy người mua. Đối chiếu trạng thái `HOAN_TAT` trên cả hai máy.

ADB chưa thấy điện thoại kết nối trong phiên triển khai. Các bước trên còn chờ thiết bị thật và cấu hình push của môi trường thử. Bộ tự động xác nhận việc gửi đến Expo bằng dịch vụ mô phỏng, kiểm tra WebView ở mức dữ liệu và thông điệp, và kiểm tra API bàn giao trực tiếp trên PostgreSQL.

## Bằng chứng kiểm thử

- Backend đạt **349/349** với Java 21, PostgreSQL 16 qua Testcontainers, migration tới V26 và thư mục ảnh riêng đặt bằng `-Dapp.media.storage-dir=<thư-mục-thử-mới>`. Lượt chạy đầu dùng đường dẫn ảnh thử mặc định vướng một ca dọn tệp mồ côi. Ca này đạt khi chạy lại cùng toàn bộ bộ test trong thư mục riêng.
- Admin-web đạt **109/109** và build Vite production thành công. Mobile đạt **380/380**, kiểm tra TypeScript và Expo export Android thành công.

| Hạng mục | Ca kiểm thử |
|---|---|
| Đăng xuất, đổi tài khoản, phiên hết hạn và phản hồi muộn từ Expo | [PushSessionIntegrationTest](../../backend/src/test/java/com/dormtrading/order/PushSessionIntegrationTest.java) chạy API thật với PostgreSQL và mô phỏng Expo. |
| ACK, lỗi mạng, đổi tài khoản và quyền Android | [PushRegistration.test.ts](../../mobile/src/notifications/PushRegistration.test.ts) kiểm tra lần thử lại, việc chờ ACK, giữ trạng thái khi JWT làm mới cùng phiên và bỏ qua phản hồi của phiên cũ. |
| Nhãn bản đồ | [NotificationsAndUx.test.tsx](../../mobile/src/notifications/NotificationsAndUx.test.tsx) kiểm tra nhãn Unicode và ký tự HTML đi qua JSON nguyên văn, cũng như từ chối sai nguồn, sai chế độ và tọa độ ngoài miền hợp lệ. |
| Tìm không dấu | [DiscoveryApiTest](../../backend/src/test/java/com/dormtrading/catalog/discovery/DiscoveryApiTest.java) kiểm tra chữ hoa, Unicode tách dấu, Đ/đ, tìm tên đồ vật, ký tự đại diện theo nghĩa đen, xếp hạng mã môn và sắp xếp giá trên PostgreSQL. |
| Lỗi web và phân trang | [RolePage.test.tsx](../../admin-web/src/pages/RolePage.test.tsx) kiểm tra 404 → 200 và nút Quay lại. [PendingProfilesPage.test.tsx](../../admin-web/src/profiles/PendingProfilesPage.test.tsx) kiểm tra 503 → 200 và các biên 0, 20, 21 hồ sơ. |

Xem trạng thái ở [roadmap](../02-roadmap-todo.md#bàn-giao-hiện-tại) và chi tiết triển khai ở [quyết định kỹ thuật](../decisions/ra-soat-dot-1-push-va-tim-kiem.md).
