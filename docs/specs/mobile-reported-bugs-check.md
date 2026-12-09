# Kiểm tra và khắc phục phản hồi UX mobile ngày 08/12/2026

## Phạm vi

Kiểm thử và khắc phục phản hồi UX mobile trên nhánh `fix/mobile-reported-bugs-ux` (tách từ `a8a200d`, giữ nguyên nhánh `huunguyen-git/test-mobile-reported-bugs`) qua Expo Go trên Android 15 (`emulator-5554`, 720 × 1280 @ 320 dpi, Metro cổng `28083`) kết nối trực tiếp backend Azure (`https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1`) bằng dữ liệu demo của nhóm. [Hướng dẫn chạy với Azure](../huong-dan-ket-noi-expo-voi-azure-backend.md).

| Luồng và vai trò | Điều khoản | Tình huống kiểm thử |
| --- | --- | --- |
| [UC-09](../use-cases/UC-09.md), [UC-10](../use-cases/UC-10.md), [UC-17](../use-cases/UC-17.md) · Người bán | FR-04–06, NFR-01–02 | Chọn/xem ảnh riêng tư trong Kho đồ, tự nhận ảnh đồ vật làm bìa tin mới (kèm khôi phục khi xóa hết ảnh), thu gọn danh mục con, hiện trường giáo trình có điều kiện, chọn khu vực + mở bản đồ ngoài app và nhập gợi ý giao nhận tùy chọn. |
| [UC-21](../use-cases/UC-21.md) · Người mua và người bán | FR-07, NFR-01 | Gửi tin hai chiều, gửi/đồng ý giá, kiểm tra 1 luồng đề nghị giá thống nhất, phân biệt trực quan bóng chat hai bên, dấu báo tin mới chuẩn (kể cả thiết bị mới đăng nhập) và nút làm mới dạng icon. |
| [UC-22](../use-cases/UC-22.md), [UC-23](../use-cases/UC-23.md), [UC-25](../use-cases/UC-25.md) · Người mua và người bán | FR-07–08, NFR-01–02 | Mang giá thương lượng sang phiếu giữ chỗ từ cả Chat và Chi tiết tin (khóa giá phía backend `409 RESERVATION_PRICE_CHANGED`), để trống giờ/địa điểm hẹn mặc định, không lặp nút đề xuất lịch khi đang có đề xuất chờ phản hồi. |
| Tài khoản, điều hướng và đơn hàng · Thành viên | NFR-01, NFR-04 | Đưa **Đơn hàng** ra thanh điều hướng 5 tab kèm badge tổng hợp (`Giữ chỗ` + `Giao dịch`), thêm Home Action Banner trên Khám phá, bộ chuyển 2 chế độ (`Giữ chỗ & lịch hẹn` ↔ `Giao dịch`), gom gọn Cài đặt tài khoản + BottomSheet xác nhận Đăng xuất, tối ưu chuyển tab mượt và phản hồi bận đồng nhất. |

## Bối cảnh tái hiện ban đầu trên Android với Azure

| Phản hồi | Triệu chứng ghi nhận trước sửa |
| --- | --- |
| Ảnh khi thêm đồ vật chỉ hiện nền xám | Chọn ảnh JPEG từ thư viện Android, form hiện `2/5` nhưng ô ảnh xám; sau khi lưu, thẻ kho và chi tiết vẫn xám dù API có phiên trả `200 image/jpeg` (không phiên trả `404`). |
| Ảnh đồ vật làm bìa mặc định | Mở form đăng tin từ Kho đồ đã chọn sẵn đồ vật nhưng mục ảnh báo `0/5` trước khi người bán tự thêm. |
| Thông tin giáo trình & danh mục con | Mục `Thông tin giáo trình` vẫn hiện dạng thu gọn khi chọn `Đồ gia dụng phòng trọ`; danh mục con của Giáo trình và Thiết bị điện mở sẵn hết trên form. |
| Khu vực giao nhận & điểm hẹn | Form chỉ có nút chọn khu vực (chưa có liên kết xem vị trí) và có ô `Điểm hẹn chi tiết` dễ gây hiểu nhầm là bắt buộc chốt cứng ngay lúc đăng tin. |
| Giờ hẹn mặc định & trùng nút đề xuất lịch | Phiếu giữ chỗ và bảng đề xuất lịch tự điền `Ngày mai 18:00`; màn chi tiết đơn có thể lặp nút đề xuất lịch bên cạnh thẻ đề xuất đang chờ phản hồi. |
| Hộp thư & Thương lượng | Còn nút chữ `Làm mới` ở Hộp thư/Chat và nút thừa `Tin đăng công khai`; thiếu badge tin mới; biểu mẫu đề nghị giá xuất hiện song song nhiều nơi; bóng chat hai bên thiếu tương phản rõ; thanh soạn tin trên Android 3 nút bị thanh điều hướng hệ thống che một phần. |
| Giữ chỗ sau khi thương lượng | Chốt giá `180.000 ₫` trong chat nhưng mở phiếu giữ chỗ từ chi tiết tin vẫn áp dụng giá niêm yết `210.000 ₫`. |
| Cài đặt, đường vào Đơn hàng & chuyển tab | Cài đặt còn hàng `Hồ sơ cá nhân` thừa, nút đăng xuất thiếu xác nhận trên một số đường, tên `Đăng xuất thiết bị này` dài; Đơn hàng bị ẩn sâu trong Hồ sơ; chuyển tab bị nháy spinner Hồ sơ và xếp chồng màn hình. |

## Sửa lỗi, quyết định UX hiện đại và kiểm thử hồi quy

Thay vì bám cứng các ghi chú thô ban đầu, đợt sửa áp dụng các mẫu thiết kế mobile UX hiện đại đồng bộ với token 3 tầng tại `mobile/src/theme.ts` (chi tiết phân tích tại [ADR kèm theo](../decisions/mobile-reported-bugs-media-inbox-reservation.md)):

| Nhóm sửa (theo commit) | Cải tiến chính đã triển khai |
| --- | --- |
| **1. Media & Ảnh bìa** (`CatalogImage`, Kho đồ, Đăng tin) | Thêm bộ nhớ đệm LRU trong RAM (`MAX_CACHE_ENTRIES = 80`, khóa theo `apiRoot + userId + path`, tự xóa khi đổi tài khoản/token) và gộp yêu cầu đang tải theo reference-count trong `CatalogImage.tsx`, tránh tải/mã hóa base64 lặp lại khi cuộn `FlatList`. Thay đồng bộ toàn bộ `<Image>` riêng tư sang `CatalogImage` (`ListingCard`, `OrdersScreen`, `OrderDetailScreen`, `ReservationRequestScreen`, `TransactionsScreen`, `TransactionDetailScreen`, Kho đồ, Đăng tin). Tự nhận ảnh từ Kho đồ làm ảnh bìa tin mới kèm nút khôi phục `"Dùng lại ảnh từ Kho đồ"` nếu người bán lỡ xóa hết ảnh. |
| **2. Form Đăng tin** (`ListingFormContent`) | Thu gọn danh mục con dạng accordion (có `disabled={formDisabled}`), chỉ hiển thị trường giáo trình khi chọn nhóm Giáo trình. Giữ chip khu vực ĐHQG-HCM gọn nhẹ kèm liên kết mở Google Maps ngoài app (`Xem {zone} trên bản đồ`) thay vì nhúng SDK bản đồ nặng. Đổi nhãn thành `"Gợi ý giao nhận (tùy chọn)"` với hướng dẫn chốt điểm hẹn cụ thể trong Hộp thư, đồng thời sửa thông báo validation cũ. |
| **3. Hộp thư & Thương lượng** (`inboxRead`, `ConversationsScreen`, `ChatScreen`) | Theo dõi mốc đọc theo từng hội thoại + cờ `initialized` khi đăng nhập thiết bị mới (không đếm oan tin cũ là chưa đọc), tự gọi `markConversationSeen` ngay khi mở trực tiếp `ChatScreen` từ chi tiết tin, bổ sung chấm chưa đọc từng dòng hội thoại. Thu gọn Hộp thư/Chat: bỏ `"Tin đăng công khai"`, dùng nút làm mới dạng icon tròn + vuốt xuống, xử lý `SafeAreaView`/`KeyboardAvoidingView` Android. Thống nhất **1 luồng đề nghị giá**: ẩn thanh mở đề nghị khi đang có đề nghị chờ phản hồi từ đối phương; khi đã chốt giá hiện duy nhất thanh **Đã chốt giá** kèm CTA `Yêu cầu giữ chỗ · <giá>`. Nâng cấp bóng chat hai bên: tin của mình căn phải nền thương hiệu (`#B54128`) chữ trắng (`#FFFFFF`), đối phương căn trái nền sáng trung tính; thẻ đề nghị phân rõ `"Bạn đề nghị giá"` / `"Đối phương đề nghị giá"`. |
| **4. Giữ chỗ & Lịch hẹn** (`ReservationRequestScreen`, `OrderDetailScreen`, `OrderService`) | Phiếu giữ chỗ tự truy vấn giá thương lượng từ hội thoại (cả từ Chat lẫn Chi tiết tin), kiểm tra lại trước khi gửi và xử lý `409 RESERVATION_PRICE_CHANGED` phía backend (khóa giá theo đúng cặp người mua–người bán–tin trong `OrderService.java`). Để trống thời gian & địa điểm hẹn mặc định ở cả phiếu giữ chỗ lẫn bảng `Đề xuất đổi lịch hẹn`. Ẩn nút đề xuất lịch trùng lặp trên thân trang và thanh dock khi đã có đề xuất lịch đang chờ phản hồi. Đồng bộ trạng thái bận/vô hiệu hóa mờ cho nút, chip và BottomSheet. |
| **5. Đơn hàng, Cài đặt & Điều hướng** (`BottomNavBar`, `OrderModeSwitcher`, `ListingsScreen`, `OrdersScreen`, `TransactionsScreen`, `SettingsScreen`, `ProfileScreen`, `AppNavigator`) | Đưa **Đơn hàng** ra tab #2 của thanh điều hướng 5 tab (`Khám phá`, `Đơn hàng`, `+ Đăng tin`, `Tin của tôi`, `Hồ sơ`/`Đăng nhập`) kèm badge tổng hợp (`unreadOrders + pendingTxCount`), khóa an toàn cho tài khoản chưa có vai trò `MEMBER`. Thêm **Home Action Banner** gọn nổi bật trên đầu `ListingsScreen` khi có giữ chỗ/bàn giao cần xử lý, bổ sung nút tắt `"Kho đồ"` trên `MyListingsScreen`, và thêm thanh chuyển 2 chế độ thống nhất `OrderModeSwitcher` (`Giữ chỗ & lịch hẹn` ↔ `Giao dịch`) ở đầu cả `OrdersScreen` và `TransactionsScreen`. Sắp xếp `SettingsScreen` theo nhóm sạch (`Tài khoản & Bảo mật`: `Đổi email`, `Đổi mật khẩu`; `Tùy chọn ứng dụng`; `Hỗ trợ & An toàn`; `Phiên đăng nhập & Quản lý tài khoản`), bỏ hàng thừa `"Hồ sơ cá nhân"`, và bổ sung BottomSheet xác nhận `Đăng xuất` (chấm dứt đăng xuất im lặng). Dùng `navigate(target, undefined, { pop: true })`, cache `ProfileScreen` không chặn hiển thị bởi ảnh thẻ sinh viên, tách trạng thái `refreshing` trên Kho đồ/Tin của tôi. |

### Bằng chứng kiểm thử trực tiếp trên Android 15 + Azure Backend

Thực hiện trực tiếp trên `emulator-5554` (Expo Go, Metro cổng `28083`) kết nối `https://dorm-backend.politeriver-f6d93ff8.eastasia.azurecontainerapps.io/api/v1` với cả hai tài khoản demo `binh.buyer@gm.uit.edu.vn` và `an.seller@gm.uit.edu.vn`:

- **Sức khỏe API & Dữ liệu thật Azure**: `GET /api/v1/health` trả `200 UP / database: CONNECTED`; `GET /api/v1/categories` (10 mục / 5 cây), `GET /api/v1/locations` (9 khu vực), `GET /api/v1/listings` (6 tin công khai), `POST /api/v1/auth/login` (cả 2 tài khoản `MEMBER`), `GET /api/v1/inventory` (10 đồ vật), media riêng tư `GET /api/v1/media/d8822712-788f-4e73-b179-dec01e012ebe` trả `200 image/jpeg (57.470 bytes)` khi có Bearer token và `404` khi thiếu phiên; `conversations`, `orders`, `notifications`, `transactions` trả `200` khớp tuyệt đối các con số trên UI (kể cả sau khi scheduler 24h trên Azure chuyển đơn quá hạn, badge đổi đồng bộ sang `3` cho `binh.buyer` và `6 = 3 giữ chỗ + 3 bàn giao` cho `an.seller`).
- **Kiểm chứng thị giác từng màn hình trên Android 15**:
  - **Khám phá (`ListingsScreen`)**: Hiển thị sắc nét thanh đầu trang, nút Hộp thư (không báo ảo trên thiết bị mới đăng nhập), nút Đơn hàng kèm badge, **Home Action Banner** (`Bạn có 3/6 giữ chỗ & giao dịch cần xử lý · Xem ngay >`) và `BottomNavBar` 5 tab với badge tổng hợp `Đơn hàng`.
  - **Đơn hàng & Giao dịch (`OrdersScreen` ↔ `TransactionsScreen`)**: Thanh chuyển 2 chế độ `Giữ chỗ & lịch hẹn [count] | Giao dịch [count]` chuyển qua lại mượt, giữ `BottomNavBar` tab `Đơn hàng` active, ảnh thumbnail tải sạch qua `CatalogImage`.
  - **Chi tiết đơn & Đề xuất lịch (`OrderDetailScreen`)**: Mở `Đề xuất đổi lịch hẹn` thấy 3 chip gợi ý không chọn sẵn, ô `Thời gian đề xuất *` và `Địa điểm gặp mặt *` để trống hoàn toàn.
  - **Hộp thư & Thương lượng (`ConversationsScreen` & `ChatScreen`)**: Không còn `"Tin đăng công khai"` hay nút chữ `"Làm mới"`, thay bằng icon làm mới tròn; tin của mình căn phải nền `#B54128` chữ trắng tương phản rõ với tin đối phương căn trái nền trắng; thanh `Đã chốt giá 180.000 ₫` hiển thị gọn với 1 nút `Yêu cầu giữ chỗ · 180.000 ₫` phía người mua; khung soạn tin nằm gọn trên thanh điều hướng 3 nút Android.
  - **Giữ chỗ theo giá thương lượng (`ReservationRequestScreen`)**: Bấm từ Chat mở phiếu giữ chỗ hiển thị đúng `Giá thỏa thuận: 180.000đ` (đối chiếu `Giá niêm yết: 210.000đ`), `Giá áp dụng: 180.000đ`, thời gian & địa điểm hẹn để trống.
  - **Kho đồ & Đăng tin (`InventoryListScreen` & `CreateListingScreen`)**: Ảnh riêng tư của `QA Walleye Anh Bia` hiển thị rõ (xanh-vàng và cam-vàng, không còn ô xám); bấm `Đăng tin` tự nhận đủ `2/5 ảnh thực` làm ảnh bìa từ cache; danh mục con mặc định thu gọn; chọn `Giáo trình & Sách học tập` mới bung danh mục con và khối `Thông tin giáo trình`; chọn `KTX Khu A ĐHQG-HCM` hiện liên kết `Xem KTX Khu A ĐHQG-HCM trên bản đồ >` và ô `Gợi ý giao nhận (tùy chọn)`.
  - **Hồ sơ & Cài đặt (`ProfileScreen` & `SettingsScreen`)**: Đã bỏ `"Hồ sơ cá nhân"`, gom gọn theo 4 nhóm chuẩn (`Tài khoản & Bảo mật` có `Đổi email`, `Đổi mật khẩu`), bấm `Đăng xuất` mở BottomSheet `Đăng xuất khỏi thiết bị này?` và xác nhận đăng xuất thật thành công về màn khách.
  - **Log runtime Android (`logcat`)**: **0 lỗi JS / 0 cảnh báo** trong toàn bộ phiên kiểm thử sau khi tải bundle sạch.

### Kết quả kiểm thử tự động

- **Mobile TypeScript**: `npx tsc --noEmit` — **0 lỗi** (`exit 0`).
- **Mobile Jest**: `npx jest --runInBand --no-cache` — **19/19 suites đạt, 333/333 tests đạt** (gồm các test mới/cập nhật: `CatalogImage.test.tsx`, `inboxRead.test.ts`, `SellerListings.test.tsx`, `Chat.test.tsx`, `Orders.test.tsx`, `DiscoveryListings.test.tsx`, `EditorialUI.test.tsx`, `SettingsScreen.test.tsx`, `App.test.tsx`).
- **Mobile Production Bundle**: `npx expo export --platform android` — **đạt** (`970 modules`, Hermes `.hbc` `3.4MB`).
- **Backend Java**: `backend/mvnw.cmd -q test-compile` — **đạt** (`exit 0`, gồm `OrderService.java` và `OrderApiTest.java`).
  - *Lưu ý phạm vi chạy thực thi backend*: Máy cục bộ trong phiên này chưa bật Docker Desktop và không có PostgreSQL chạy trên cổng `5432/5433`, nên chưa chạy lại integration test Testcontainers `OrderApiTest` tại máy; mã backend giữ nguyên phần khóa giá và test `14/14` đã biên dịch sạch (`test-compile` pass), sẵn sàng chạy trên CI hoặc máy có Docker/PostgreSQL 16.

### Tồn đọng / Việc cần thực hiện tiếp

1. **Triển khai backend lên Azure**: Bản Azure hiện hành chưa có thay đổi khóa giá giữ chỗ trong `OrderService.java` (`409 RESERVATION_PRICE_CHANGED`). Client mobile tương thích ngược với cả bản Azure hiện tại (tự kiểm tra hội thoại trước khi gửi) lẫn bản backend mới sau khi triển khai.
2. **Đo hiệu năng & thiết bị thật (`P4-02`)**: Các số đo thực tế về độ mượt chuyển tab, camera vật lý và iOS cần xác nhận trên bản phát hành (release build) ở điện thoại thật.

[Quyết định kỹ thuật và UX chi tiết](../decisions/mobile-reported-bugs-media-inbox-reservation.md).
