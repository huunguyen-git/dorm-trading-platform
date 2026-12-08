# Quyết định kỹ thuật & UX: Media riêng tư, Hộp thư, Giữ chỗ và Điều hướng Mobile

Tài liệu ghi nhận các lựa chọn thiết kế, lý do và tác động cho đợt khắc phục phản hồi UX mobile trên nhánh `fix/mobile-reported-bugs-ux`.

## 1. Media riêng tư có bộ nhớ đệm (`CatalogImage`) và ảnh bìa từ Kho đồ

- **Lựa chọn:** Tải ảnh nội bộ (`/api/v1/media/{uuid}` thuộc `EXPO_PUBLIC_API_URL`) thông qua `attachment(path, signal)` với Bearer token, mã hóa sang `data:` URI cho JPEG/PNG/WebP và lưu vào **bộ nhớ đệm LRU trong RAM** (`MAX_CACHE_ENTRIES = 80`, khóa `${apiRoot}|${authScope}|${path}`), kèm gộp yêu cầu song song (in-flight deduplication có reference-count để chỉ `abort()` khi consumer cuối unmount) và tự xóa toàn bộ cache khi `token` hoặc `user.id` thay đổi. Ảnh công khai (`CONG_KHAI`/`GIU_CHO` trên `ListingCard`) đặt `authenticated={false}` để dùng bộ tải ảnh gốc của hệ điều hành.
- **Lý do:** React Native `<Image source={{ headers: { Authorization } }}>` không ổn định trên Android/Expo Go khiến ảnh riêng tư hiện ô xám; nếu không có cache, cuộn `FlatList` sẽ tải lại và mã hóa base64 lặp đi lặp lại gây giật.
- **Ảnh bìa từ Kho đồ:** Khi tạo tin mới, form tự gom ảnh từ các đồ vật đã chọn (tối đa 5 ảnh, loại trùng, ảnh đầu là ảnh bìa) cho tới lần người bán chủ động chỉnh ảnh. Bổ sung nút khôi phục `"Dùng lại ảnh từ Kho đồ"` nếu người bán lỡ xóa trắng toàn bộ ảnh trong khi vẫn còn chọn đồ vật.
- **Tác động:** Áp dụng thống nhất `CatalogImage` tại toàn bộ màn Kho đồ, Đăng tin, Thẻ tin, Đơn hàng và Giao dịch; giữ ranh giới bảo mật khi đổi tài khoản.

## 2. Form Đăng tin: Danh mục thu gọn, khu vực kèm Google Maps và gợi ý giao nhận tùy chọn

- **Lựa chọn:**
  - Thu gọn danh mục con dưới từng nhóm cha dạng accordion (tôn trọng `disabled={formDisabled}`), chỉ hiển thị khối `Thông tin giáo trình` khi chọn danh mục giáo trình.
  - Giữ chip khu vực ĐHQG-HCM gọn nhẹ kèm liên kết mở Google Maps ngoài app (`Xem {zone} trên bản đồ`) thay vì nhúng bản đồ native (`react-native-maps`).
  - Giữ ô `"Gợi ý giao nhận (tùy chọn)"` với mô tả rõ ràng rằng hai bên sẽ chốt điểm hẹn cụ thể khi trao đổi trong Hộp thư.
- **Lý do:** Nhúng SDK bản đồ native tăng kích thước ứng dụng, đòi hỏi cấu hình API key/quyền vị trí phức tạp trong Expo Go mà không cải thiện tốc độ đăng tin trong khuôn viên KTX ĐHQG-HCM vốn đã chuẩn hóa 9 khu vực. Việc giữ gợi ý tùy chọn vừa linh hoạt cho người bán muốn ghi sẵn sảnh tòa, vừa không ép buộc chốt lịch sớm.

## 3. Hộp thư & Thương lượng: Mốc đọc chuẩn, 1 luồng đề nghị giá và bóng chat hai bên

- **Lựa chọn:**
  - **`inboxRead.ts`**: Lưu mốc đọc theo từng hội thoại (`perConversation`) kết hợp mốc nền `seenThrough` và cờ `initialized` theo cặp `apiRoot + userId`. Khi đăng nhập lần đầu trên thiết bị mới (`initialized = false`), đồng bộ baseline thay vì gắn toàn bộ lịch sử cũ thành chưa đọc. Tự gọi `markConversationSeen` ngay cả khi mở `ChatScreen` trực tiếp từ `ListingScreen`. Hiển thị chấm chưa đọc và nhấn mạnh dòng xem trước cho từng hội thoại chưa đọc.
  - **1 luồng đề nghị giá duy nhất**: Thay vì luôn mở sẵn khung nhập đề nghị ở thanh dưới song song với thẻ đề nghị đang chờ, thu gọn lối vào thành 1 nút viên thuốc `Đề nghị giá` — và **ẩn hoàn toàn** lối vào này khi đối phương đang có đề nghị chờ phản hồi để thẻ đề nghị (`Chấp nhận` / `Đề xuất lại` / `Từ chối`) là điểm thao tác duy nhất. Khi đã chốt giá, hiển thị duy nhất thanh **Đã chốt giá** kèm CTA `Yêu cầu giữ chỗ · <giá>` cho người mua.
  - **Phân biệt tin nhắn hai bên**: Tin văn bản của mình căn phải, nền màu thương hiệu (`#B54128`), chữ trắng (`#FFFFFF`), bo góc định hướng; tin đối phương căn trái, nền bề mặt sáng trung tính, chữ tối. Thẻ đề nghị giới hạn `maxWidth: '82%'` với tiêu đề `"Bạn đề nghị giá"` vs `"Đối phương đề nghị giá"`.
  - **Gọn giao diện & bàn phím Android**: Bỏ `"Tin đăng công khai"`, thay nút chữ `"Làm mới"` bằng icon tròn ở cả Hộp thư và Chat, sửa `SafeAreaView`/`KeyboardAvoidingView` tránh thanh điều hướng 3 nút Android che nút Gửi.

## 4. Giữ chỗ theo giá thương lượng và không tự điền giờ hẹn

- **Lựa chọn:**
  - Client tra cứu giá thỏa thuận của hội thoại khi mở `ReservationRequestScreen` (trực tiếp theo `conversationId` từ Chat hoặc tra theo `listingId` từ Chi tiết tin), kiểm tra lại ngay trước khi gửi và xử lý `409 RESERVATION_PRICE_CHANGED` để hiển thị giá mới cho người mua xác nhận lại.
  - Backend (`OrderService.java`) khóa bản ghi tin và đối chiếu giá thỏa thuận đã chấp nhận của đúng cặp người mua–người bán–tin có phí (tin tặng vẫn giữ `0đ`), trả `409 RESERVATION_PRICE_CHANGED` nếu giá gửi lên lệch.
  - Để trống mặc định thời gian và địa điểm hẹn ở cả `ReservationRequestScreen` lẫn `OrderDetailScreen` (`schedule-proposal-sheet`), chỉ điền khi người dùng chủ động chạm chip gợi ý hoặc nhập tay.
  - Ẩn nút đề xuất lịch trùng lặp trên thân trang và thanh dock dưới đáy `OrderDetailScreen` khi đang có đề xuất lịch chờ phản hồi.

## 5. Đưa Đơn hàng ra ngoài, gom Cài đặt và tối ưu chuyển tab

- **Lựa chọn:**
  - Nâng cấp `BottomNavBar` thành 5 tab cân đối (`Khám phá`, `Đơn hàng`, `+ Đăng tin`, `Tin của tôi`, `Hồ sơ`/`Đăng nhập`), trong đó tab `Đơn hàng` hiện badge tổng hợp `useOrders.unreadCount + useTransactions.pendingActionCount` (ẩn/khóa khi chưa phải `MEMBER`). Chuyển `Kho đồ` thành lối tắt gọn ở đầu `MyListingsScreen` (vẫn giữ lối vào trong `ProfileScreen`).
  - Thêm **Home Action Banner** nổi bật gọn nhẹ ngay đầu `ListingsScreen` khi người dùng có giữ chỗ hoặc bàn giao cần xử lý, dẫn thẳng vào trung tâm Đơn hàng.
  - Hợp nhất trải nghiệm giữa `OrdersScreen` và `TransactionsScreen` bằng thanh chuyển 2 chế độ `OrderModeSwitcher` (`Giữ chỗ & lịch hẹn [count]` | `Giao dịch [count]`) và giữ `BottomNavBar` đồng nhất ở cả hai màn.
  - Tổ chức lại `SettingsScreen` theo 4 nhóm chuẩn (`Tài khoản & Bảo mật` gồm `Đổi email` và `Đổi mật khẩu`; `Tùy chọn ứng dụng`; `Hỗ trợ & An toàn`; `Phiên đăng nhập & Quản lý tài khoản`), loại bỏ hàng thừa `"Hồ sơ cá nhân"` và thêm BottomSheet xác nhận `Đăng xuất` (không còn đăng xuất im lặng).
  - Tối ưu cảm giác mượt chuyển tab: `BottomNavBar` điều hướng với `{ pop: true }` giảm xếp chồng stack; `ProfileScreen` dùng cache theo `user.id` và tải ảnh thẻ sinh viên không chặn nội dung chính; `InventoryListScreen` và `MyListingsScreen` tách `refreshing` khỏi trạng thái tải nền.

Kết quả kiểm chứng tự động và trực tiếp trên Android 15 + Azure xem tại [báo cáo kiểm thử mobile](../specs/mobile-reported-bugs-check.md#sửa-lỗi-quyết-định-ux-hiện-đại-và-kiểm-thử-hồi-quy).
