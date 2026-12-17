# Đợt 2 sau tổng rà soát UniPass

Thực hiện trên nhánh `feat/ra-soat-dot-2`, tiếp nối các sửa đổi của [đợt 1](ra-soat-dot-1.md). Phạm vi lấy từ [lộ trình rà soát 12/12](../ra-soat-san-thuong-mai-2026-12-12.md#lộ-trình-đầu-tư-đề-xuất).

| Hạng mục | Yêu cầu | Phép thử |
|---|---|---|
| UC-19, UC-20 · Tìm tin | FR-06, NFR-01 | Duyệt đủ tập 12.000 tin, kể cả khi trùng khóa sắp xếp. Đổi bộ lọc bắt đầu lại. Đổi từ GPS sang KTX B dùng gốc mới. |
| UC-21 · Hộp thư | FR-07, NFR-01 | Thấy hội thoại thứ 51, tin nhắn thứ 501, đề nghị giá cũ và chỉ đọc được hội thoại của mình. |
| UC-08, UC-21, UC-22–UC-29 · Gửi push | NFR-01, NFR-03 | Việc gửi sống qua lần khởi động lại, thử lại phù hợp, nhận ticket và receipt. Thu hồi phiên chặn lần gửi tiếp theo. |
| UC-02, UC-29, UC-37, UC-38 · Trực vận hành và báo cáo | FR-01, FR-15, FR-16, NFR-01 | Đúng quyền theo vai trò, hàng đợi có liên kết, số liệu đối soát với PostgreSQL và dùng giờ Việt Nam. |
| Hạ tầng kiểm tra thí điểm | NFR-04 | Đo p95 trên dữ liệu thử, thử khôi phục DB và ảnh vào môi trường riêng. Ghi riêng kết quả thí điểm và số đo thực tế. |

## Kiểm tra lại sau review PR #62

[Nhận xét của reviewer](https://github.com/huunguyen-git/dorm-trading-platform/pull/62#pullrequestreview-6312882663) và các tình huống cần giữ khi thay đổi tiếp.

| Task và tác nhân | Điều khoản | Cách tái hiện và kết quả cần đạt |
|---|---|---|
| P2-03 · UC-21 · Người mua và người bán | FR-07, NFR-01 | Mở tin 2–501 và giữ phản hồi tải tin 1. Thêm tin 502, làm mới rồi trả tin 1. [Chat.test.tsx](../../mobile/src/chat/Chat.test.tsx) kiểm đủ 502 ID theo thứ tự. Khi hai trang tách rời hoặc chỉ trùng đề nghị giá được ghim, vẫn tải tiếp từ mốc mới. |
| P2-04 · Thành viên dùng push | NFR-01, NFR-03 | Cấp quyền, tắt rồi bật lại trong cài đặt khi ứng dụng còn chạy. [PushRegistration.test.ts](../../mobile/src/notifications/PushRegistration.test.ts) mô phỏng thay đổi quyền, kể cả khi yêu cầu đăng ký chưa xong. App kiểm lại khi trở về tiền cảnh, tránh hỏi lại và chỉ gửi lại token sau khi được cấp lại quyền. |
| P3-06 · UC-38 · Quản trị viên cấp cao | FR-16 | Tạo ba giao dịch cùng tháng, một giao dịch thật, một có người mua demo và một có người bán demo. Trang cỡ 1 chỉ hiện giao dịch thật, không có trang sau. Số mở, số đóng và thời gian trung bình đều lấy từ giao dịch thật. |
| P3-03, P3-05, P3-06 · UC-29, UC-34, UC-37 · Kiểm duyệt viên | FR-09, FR-10, FR-11, NFR-01 | So Tổng quan với các API hàng đợi theo từng người trực, gồm cả trường hợp người trực là một bên liên quan. Tranh chấp chuyển xử lý lúc 00h30 thứ Sáu giờ Việt Nam và chưa lưu hạn sẽ đến hạn lúc 00h30 thứ Tư. Kiểm cả thời điểm ngay trước và đúng hạn, thứ tự ưu tiên và từng ngày trong tuần. |

Hai nhóm kiểm tra backend nằm trong [ReportModerationAndStatisticsIntegrationTest](../../backend/src/test/java/com/dormtrading/ReportModerationAndStatisticsIntegrationTest.java). Kiểm thử quyền trong Jest dùng mô phỏng Expo. Khi nghiệm thu trên máy thật, giữ nguyên phiên và kiểm tra nhận thông báo ở nền sau khi bật lại quyền.

Sau sửa, **360/360** test backend trên PostgreSQL 16, **388/388** test mobile và **110/110** test admin-web đạt. Đã kiểm tra TypeScript, đóng gói backend, build Vite và export Android. Trong lần chạy toàn bộ backend, p95 trên máy thử là 21 ms cho Tổng quan và 21 ms cho báo cáo tranh chấp tháng, mỗi API 20 yêu cầu tuần tự.

## CI của PR #62

P0-04 · [Job backend bị lỗi](https://github.com/huunguyen-git/dorm-trading-platform/actions/runs/48997463388/job/150705973931) dừng ở bước chuẩn bị hộp thư Mockito trong `ListingApiTest`. Log còn ghi nhận năm lượt dọn bằng chứng đọc đồng hồ giả trước khi test thiết lập thời gian. Kéo dài khoảng cách giữa các lượt chạy vẫn cho phép lượt đầu khởi động cùng Spring.

- [SchedulingIsolationIntegrationTest](../../backend/src/test/java/com/dormtrading/SchedulingIsolationIntegrationTest.java) kiểm tra profile `test` không tự chạy tác vụ, vẫn có thể gọi gửi OTP và dọn bằng chứng, đồng thời kiểm tra profile `prod` đăng ký được tác vụ theo lịch.
- [ListingApiTest](../../backend/src/test/java/com/dormtrading/catalog/listing/ListingApiTest.java) dùng hộp thư trong bộ nhớ, xóa mã cũ trước mỗi ca và kiểm tra OTP đã đến đúng địa chỉ trước khi xác minh. Ca truy cập kho sau ngày 30 vẫn kiểm tra mở khóa, phiên bản và dữ liệu bằng chứng.
- Trên cấu hình cũ, phép kiểm tra cô lập lịch thất bại và log ghi nhận lỗi đọc đồng hồ. Sau sửa, **25/25** ca đạt trên JDK 21, UTC và Docker, gồm 10 ca tin đăng, 5 ca tác vụ tranh chấp, 1 ca SMTP qua MailDev, 7 ca báo cáo và 2 ca cô lập lịch. Log không còn lỗi tác vụ nền. Đối chiếu lần chạy toàn bộ trên [CI của PR #62](https://github.com/huunguyen-git/dorm-trading-platform/pull/62/checks).

## Review vòng 2 · 13/12

[Nhận xét trên PR #62](https://github.com/huunguyen-git/dorm-trading-platform/pull/62#pullrequestreview-6318916806) được kiểm tra theo các tình huống sau.

| Phạm vi | Kiểm tra |
|---|---|
| P2-04 · NFR-01 · Rollback push | `PushMigrationIntegrationTest` tạo schema V24 có tài khoản, phiên và token, nâng lên V30, đăng ký lại qua service, chạy câu lệnh đăng ký V24 cho token cũ và mới, rồi gắn lại phiên. [Quy trình đổi image](../../infra/demo/README.md) |
| P2-04 · NFR-03 · Lưu lịch sử push | `PushSessionIntegrationTest` dọn phiên khi đã có ticket. Việc chưa gửi bị hủy, receipt vẫn cập nhật và bản ghi hết hạn được dọn sau 14 ngày. |
| P2-03 · UC-21 · FR-07, NFR-01 | `ChatIntegrationTest` kiểm quyền và đề nghị ngoài 500 tin mới nhất. `Chat.test.tsx` kiểm nhãn đồng ý và từ chối sau khi tải lịch sử và làm mới. |
| P3-02, P3-03 · UC-27, UC-29 · FR-09 | `TransactionHandoverApiTest` và `DisputeApiTest` đối chiếu phương thức hoàn tất khi người mua dùng OTP hoặc kiểm duyệt viên quyết định từ cùng trạng thái chờ xử lý. |
| P2-02 · UC-19 · FR-06 | `DiscoveryApiTest` đối chiếu `page` và `offset` trên 12.000 tin, kể cả khi trang tiếp theo vượt 10.000 dù vị trí hiện tại còn hợp lệ. |

Kết quả chạy riêng đạt **42/42** test backend và **41/41** test chat mobile. TypeScript đạt. Compose nhận giá trị tắt push khi rollback. Phép thử V24 dùng câu lệnh đăng ký của image cũ trên PostgreSQL 16, chưa khởi động lại image cũ.

## Đầu ra

- Backend V27 bổ sung mốc phân trang cho tin, hộp thư, tin nhắn và hàng đợi push theo phiên. V28 bổ sung sự kiện khám phá, tìm, xem tin, mở chat và các mốc giao dịch để thống kê. [Hợp đồng API và định nghĩa số liệu](../decisions/ra-soat-dot-2-phan-trang-push-va-so-lieu.md)
- Mobile dùng mốc tải tiếp và giữ lịch sử đã tải khi làm mới. Cài đặt lấy khu vực từ danh mục backend. Đổi từ GPS sang khu vực dùng tọa độ tâm khu vực của backend.
- Web có [Tổng quan vận hành](../../admin-web/src/pages/OperationsDashboard.tsx) và phần [Tranh chấp theo tháng](../../admin-web/src/gov/StatisticsPage.tsx). Vai trò cấp cao xem hồ sơ và kết quả tranh chấp theo tháng, còn kiểm duyệt viên vào trực tiếp các hàng đợi từ Tổng quan.

## Cách nghiệm thu

1. Với tài khoản thử, đặt KTX B làm khu vực mặc định sau khi đã bật vị trí hiện tại. Sắp theo khoảng cách và so gốc trong kết quả với tọa độ KTX B. Đổi khu hoặc điều kiện tìm khi đang tải tiếp để kiểm tra app bắt đầu lại.
2. Mở hộp thư có hơn 50 hội thoại. Trong hội thoại dài, tải tin cũ khi đang đọc ở giữa màn hình, tạo tin mới từ máy còn lại và xác nhận vị trí cuộn. Đối chiếu đề nghị cũ còn chờ và thử trực tiếp bằng tài khoản ngoài hội thoại.
3. Trên môi trường thử có Expo, xác nhận in-app và remote push cùng mã sự kiện. Mô phỏng lỗi tạm thời rồi dừng worker khi đang giữ lease. Khởi động lại worker và đối chiếu ticket, receipt, số lần gửi và phiên còn hiệu lực. Thử cả lỗi token hết đăng ký.
4. Lọc Tổng quan theo KTX B, đối chiếu số liệu sự kiện và hàng đợi với DB. Đối chiếu báo cáo tháng với một tranh chấp mở trước nửa đêm ngày cuối tháng và đóng sau nửa đêm theo giờ Việt Nam. Dùng tài khoản kiểm duyệt viên để xác nhận giới hạn báo cáo tháng.

| Bằng chứng tự động | Kết quả kiểm tra |
|---|---|
| [DiscoveryApiTest](../../backend/src/test/java/com/dormtrading/catalog/discovery/DiscoveryApiTest.java) | Duyệt đủ 12.000 ID trên HTTP, xác nhận biên API cũ và mốc chia trang theo khoảng cách. |
| [ChatIntegrationTest](../../backend/src/test/java/com/dormtrading/chat/ChatIntegrationTest.java) | Hội thoại thứ 51, 501 tin văn bản và đề nghị đang chờ. Kiểm quyền mốc hộp thư và lịch sử. |
| [PushSessionIntegrationTest](../../backend/src/test/java/com/dormtrading/order/PushSessionIntegrationTest.java) | Rollback giữ nhất quán, xử lý lặp, lease qua worker mới, lỗi 503, ticket, receipt và thu hồi phiên. |
| [ReportModerationAndStatisticsIntegrationTest](../../backend/src/test/java/com/dormtrading/ReportModerationAndStatisticsIntegrationTest.java) | Đối soát log tìm, quyền truy cập Tổng quan và tranh chấp có mốc mở và đóng ở hai tháng khác nhau. |
| [DatabaseMediaRecoveryTest](../../backend/src/test/java/com/dormtrading/catalog/media/DatabaseMediaRecoveryTest.java) | Phục hồi PostgreSQL vào database thử khác và ảnh vào thư mục riêng. Đọc bản ghi media, kiểm kích thước và so nội dung ảnh. Xác nhận bản ghi và ảnh sinh sau điểm chụp vắng mặt trong bản phục hồi. |

Trước review PR #62, kết quả đạt **356/356** backend trên PostgreSQL 16 qua Testcontainers, **110/110** admin-web và **383/383** mobile. Build Vite, kiểm tra TypeScript và Expo export Android đạt. Kết quả tiếp nhận ghi ở [roadmap](../02-roadmap-todo.md#bàn-giao-hiện-tại).

## Diễn tập khôi phục và thí điểm

- Trong lần diễn tập trước review PR #62, khôi phục và đọc lại ảnh mất **4,686 giây** từ lúc mô phỏng sự cố. Điểm chụp cách thời điểm sự cố **274 ms**. Một cặp bản ghi–ảnh tạo sau điểm chụp không có trong bản phục hồi như dự kiến.
- Lượt diễn tập tự động dùng PostgreSQL 16 qua Testcontainers, bản dump `pg_dump` và bản sao ảnh cùng điểm chụp. Thời gian khôi phục tính từ sự cố mô phỏng đến khi kiểm ảnh đọc được. Tuổi điểm chụp tính từ thời điểm chụp đến sự cố mô phỏng. Ca thử có một cặp bản ghi–ảnh được tạo sau điểm chụp. [PostgreSQL pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) · [PostgreSQL pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html)
- Với môi trường thí điểm, dừng ghi trong khoảng chụp đồng bộ, lưu dump DB và ảnh theo cùng phiên bản, rồi phục hồi vào DB và kho ảnh riêng. Kiểm số bản ghi, ảnh đại diện cùng một ảnh hạn chế quyền, và chạy luồng tìm → giữ chỗ → bàn giao. Ghi thời điểm chụp, thời gian khôi phục và mức mất dữ liệu quan sát được trước khi xác lập chỉ tiêu vận hành.
- KTX B là khu vực thử cục bộ. Thí điểm với người dùng thật cần môi trường, dữ liệu được phép sử dụng, người trực và bản cài có cấu hình push. Chỉ số chạy tại máy này dùng làm mốc đối chiếu khi thí điểm.

### Độ trễ HTTP tại máy thử trước review PR #62

| API | Số mẫu tuần tự | p95 |
|---|---:|---:|
| Tin đăng theo cursor, 50 tin/trang trên 12.000 tin | 240 | 27 ms |
| Hộp thư theo cursor | 20 | 64 ms |
| Lịch sử tin nhắn | 20 | 52 ms |
| Tổng quan vận hành | 20 | 37 ms |
| Tranh chấp theo tháng | 20 | 30 ms |

Yêu cầu chạy tuần tự qua HTTP loopback tới backend và PostgreSQL 16 thử nghiệm. Tập dữ liệu tổng hợp dùng để đối chiếu hành vi và có chung môi trường với bộ test. Số đo thí điểm và mục tiêu SLA còn chờ môi trường thực tế.
