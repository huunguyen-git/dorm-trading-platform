# Gắn push với phiên và lập chỉ mục tìm kiếm không dấu

## Đăng ký push theo phiên mobile

Migration V25 dùng token Expo để nhận diện bản cài đặt và lưu liên kết tới `auth_session.id`. Đăng ký lại token trên phiên mới chuyển liên kết sang phiên đó. Khóa phiên khi đăng ký để yêu cầu đang chạy không thể khôi phục liên kết đã bị thu hồi thành công khi đăng xuất. Worker rà lại hiệu lực của phiên ngay trước khi gửi đến từng thiết bị. Phản hồi loại token từ Expo chỉ xóa bản ghi đã dùng cho chính lần gửi đó.

Các dòng V24 chỉ có mã người dùng nên V25 xóa đăng ký cũ. Thiết bị đăng ký lại khi người dùng mở app với phiên còn hiệu lực. Banner push dùng nội dung chung vì Expo và APNs/FCM có thể đã tiếp nhận một push trước lúc người dùng đăng xuất. Khi nâng cấp, thông báo trong app vẫn đọc từ dữ liệu hiện có. [Cách Expo chuyển tiếp push](https://docs.expo.dev/push-notifications/sending-notifications/)

## Tìm từ khóa theo biểu diễn chuẩn hóa

Migration V26 tạo hàm chuẩn hóa bất biến và thay hai chỉ mục trigram cho nội dung tin và tên đồ vật. Cả mẫu tìm và dữ liệu lập chỉ mục dùng cùng hàm. Các ký tự tìm kiếm `%`, `_` và dấu gạch chéo ngược vẫn được tìm theo nghĩa đen. Nội dung và mã hiển thị tiếp tục lấy từ cột gốc. [Chuẩn hóa Unicode trong PostgreSQL](https://www.postgresql.org/docs/16/functions-string.html) · [Chỉ mục trigram](https://www.postgresql.org/docs/16/pgtrgm.html)
