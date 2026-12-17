# Phân trang, xử lý push và số liệu vận hành đợt 2

## API phân trang

- Tin đăng dùng `GET /api/v1/listings?cursor=start&size=20` để bắt đầu. Các lượt tiếp theo dùng `nextCursor` cùng bộ lọc và kích thước trang. `hasNext` dựa trên một dòng đọc thêm. Tổng số tin chỉ tính ở lượt đầu để các lượt tiếp theo tránh chạy lại truy vấn đếm. Mốc sắp xếp gồm thứ hạng từ khóa khi có, giá hoặc khoảng cách khi được chọn, thời điểm đăng và ID. Kết quả phản ánh dữ liệu đang công khai tại mỗi lượt đọc.
- API `page` và `offset` trước đây vẫn dùng được. `totalPages` của API cũ phản ánh số trang có thể truy cập trong giới hạn cũ. Mobile đối chiếu phiên bản phản hồi và loại ID lặp khi nối trang.
- Hộp thư dùng `GET /api/v1/conversations?cursor=start` và `nextCursor`. Lịch sử dùng `olderCursor` từ chi tiết hội thoại và `GET /api/v1/conversations/{id}/messages?before=…`. Đề nghị đang chờ vẫn có trong chi tiết dù nằm ngoài 500 tin gần nhất. Backend xác thực người tham gia ở mỗi trang lịch sử. Mốc hộp thư từ tài khoản khác và mốc tìm tin dùng với bộ lọc khác đều nhận `INVALID_CURSOR`.
- Mobile giữ cửa sổ tin nhắn từ khi bắt đầu tải lịch sử để tránh mất tin vừa bị đẩy ra ngoài 500 tin gần nhất. Chỉ áp dụng trang cũ khi phiên và mốc tải vẫn khớp. Nếu hai cửa sổ tách rời hoặc chỉ trùng đề nghị giá được ghim, người dùng tải tiếp từ mốc mới để bù khoảng trống.
- Khu vực mặc định dùng danh sách từ `GET /api/v1/locations`. Khi đổi hoặc xóa khu vực, mobile bỏ tọa độ và bán kính GPS cũ. Backend lấy tọa độ tâm khu vực khi người dùng sắp xếp theo khoảng cách.

- Với `offset`, API tính trang tiếp theo theo vị trí thực cộng kích thước trang, tối đa 10.000. Giới hạn 500 chỉ áp dụng khi phân trang bằng `page`.
- Khi đề nghị trong lịch sử vẫn chờ nhưng đã mất ghim, app đọc `GET /api/v1/conversations/{conversationId}/offers/{offerId}`. Backend kiểm tra người tham gia, hội thoại và loại tin. Nếu lỗi mạng, lần làm mới sau sẽ kiểm tra lại.

## Push

V29 cho phép đăng ký theo định dạng V24 để [rollback image](../../infra/demo/README.md). Cập nhật kiểu cũ xóa liên kết phiên trước đó. Worker vẫn yêu cầu phiên khớp với người nhận. Mã phiên trong outbox là một phần của khóa chống lặp, được giữ sau khi dọn phiên để tiếp tục lấy receipt và áp dụng hạn lưu 14 ngày. Bảng thiết bị vẫn tự xóa liên kết khi phiên bị xóa.

Mỗi lần ứng dụng trở về tiền cảnh, mobile đọc lại quyền hệ điều hành, kể cả khi đã đăng ký. Nếu lần đăng ký trước còn chạy, ứng dụng kiểm lại sau khi nhận kết quả. Khi quyền vẫn được cấp và thiết bị đã đăng ký, ứng dụng bỏ qua bước lấy và gửi lại token. Khi người dùng bật lại quyền đã tắt, ứng dụng đăng ký lại theo phiên hiện tại.

V27 lưu từng sự kiện và phiên thiết bị trong giao dịch dữ liệu đã tạo thông báo hoặc tin nhắn. Khóa chính chống ghi lặp theo cặp sự kiện và phiên. Worker nhận tối đa 12 việc bằng `FOR UPDATE SKIP LOCKED`, cấp lease 120 giây và gửi bên ngoài khóa DB. Lease hết hạn cho phép worker khác tiếp tục. Worker kiểm lại phiên trước khi gửi và giữ ID phiên trên payload.

Lỗi gửi tạm thời thử lại theo thời gian chờ tăng dần từ 30 giây, tối đa tám lần. Ticket hợp lệ được lưu trước khi thăm dò receipt sau 15 phút. Worker kiểm tra lại receipt còn thiếu trong tối đa 23 giờ và chỉ gỡ liên kết thiết bị đã thực sự dùng khi Expo báo `DeviceNotRegistered`. Bản ghi đã xử lý được giữ 14 ngày. Trạng thái `DELIVERED` xác nhận APNs hoặc FCM đã nhận theo receipt. [Ticket, receipt và lỗi Expo](https://docs.expo.dev/push-notifications/sending-notifications/)

Thông báo trong app, remote push và banner cục bộ dùng cùng ID. Mobile lọc banner lặp trong tiền cảnh. Sự cố sau khi Expo nhận yêu cầu và trước khi worker lưu ticket vẫn có thể phát sinh một lượt gửi lặp ngoài app.

## Định nghĩa số liệu

- V28 ghi trạng thái niêm yết, tạo hội thoại và các mốc giao dịch cùng với transaction tương ứng. Sự kiện dùng khóa duy nhất gồm loại và ID thực thể. V30 ghi phương thức hoàn tất và sửa sự kiện cũ theo hành động `COMPLETED_BY_OTP` hoặc `MODERATOR_DECIDED_COMPLETE` trong lịch sử giao dịch. Cả hai hành động đều có thể xuất phát từ `CHO_XU_LY`. Hủy ghi giai đoạn và vai trò khi có dữ liệu nguồn.
- Lượt tìm có điều kiện và lượt khám phá được ghi ở trang đầu khi mobile gửi mã yêu cầu. Log lưu mã khu vực công khai, mã môn nhận diện từ danh mục tin, số tin khớp và số thẻ trả về. Văn bản tự do, định danh người tìm, tọa độ GPS, nội dung chat, OTP và ảnh bằng chứng nằm ngoài log. Lượt tài khoản demo và lượt người bán tự xem tin bị loại theo dữ liệu nguồn. Các số đếm là số sự kiện, có thể gồm nhiều lượt của một người.
- Số việc trên Tổng quan phụ thuộc vào người trực đã xác thực. Nhóm báo cáo dùng chung truy vấn đếm với hàng đợi UC-37. Các hàng đợi tranh chấp, đánh giá và khiếu nại loại hồ sơ mà người trực là một bên liên quan. Tranh chấp ưu tiên hạn đã lưu. Nếu thiếu hạn, thứ tự hàng đợi và Tổng quan cùng tính ba ngày làm việc từ lúc chuyển xử lý theo giờ Việt Nam, bỏ qua thứ Bảy và Chủ nhật. Đến đúng hạn thì tính quá hạn.
- Báo cáo tranh chấp tháng loại giao dịch nếu bên mua hoặc bên bán có cờ `marketplace_demo` trước khi tính tổng, tính thời gian trung bình và phân trang. Hàng đợi xử lý vẫn theo quyền người trực để khớp với những việc họ mở được.
- Tổng quan cho kiểm duyệt viên và quản trị cấp cao hiển thị hàng đợi hiện tại và số lượt từ đầu tuần giờ Việt Nam. Bộ lọc khu vực áp cho số liệu hoạt động. Báo cáo tranh chấp chỉ dành cho quản trị cấp cao. Số mở dùng thời gian chuyển xử lý. Số kết thúc dùng quyết định hoặc thời điểm giao dịch chuyển sang trạng thái cuối. Một vụ mở tháng trước và đóng tháng này được tính vào hai kỳ tương ứng. Thời gian xử lý tính theo giờ thực tế.
