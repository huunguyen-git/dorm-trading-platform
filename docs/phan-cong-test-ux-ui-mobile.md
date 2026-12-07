# Phân công Kiểm thử UX/UI Mobile App (Nhóm 14 · 5 Thành viên)

Tài liệu này dùng để kiểm thử toàn diện **giao diện (UI)**, **trải nghiệm người dùng (UX)**, **tính nhất quán thiết kế** và **độ phủ chức năng** trên ứng dụng **Mobile (`mobile/`)** trước khi tổng duyệt. Phạm vi phủ trọn **20/20 màn hình** trong [`AppNavigator.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/navigation/AppNavigator.tsx) cùng toàn bộ các `BottomSheet`, `Modal`, `Toast`, thanh điều hướng và trạng thái biên.

> [!NOTE]
> Tài liệu chỉ tập trung vào **Mobile App**. Hai nhánh đang chờ ghép từ thành viên (`feat/tnguyen-p2-06` với `ReportScreen` và `feat/tnguyen-p3-05` với `MyReviewsScreen`, `ReviewComplaintScreen`) được gắn chú thích sẵn vào Cụm 3 và Cụm 5 để nhóm test nối tiếp ngay khi merge.

---

## 1. Chuẩn bị Môi trường & Tài khoản Test Song song

Để 5 người test cùng lúc mà không ghi đè hoặc làm văng phiên của nhau, dùng dữ liệu mẫu từ [`DemoHandoverDataSeeder.java`](file:///d:/UIT/SE100/Project/dorm-trading-platform/backend/src/main/java/com/dormtrading/order/DemoHandoverDataSeeder.java) (kèm Maildev tại `http://localhost:1080` để đọc OTP email) theo bảng sau:

| Tài khoản / Vai trò | Email / Thông tin đăng nhập | Mật khẩu | Cụm sử dụng chính | Lưu ý tránh đụng dữ liệu |
|---|---|---|---|---|
| **Tài khoản tự đăng ký mới** | Tự tạo qua màn Đăng ký (`@gm.uit.edu.vn` / `@uit.edu.vn`) | Tự đặt | **Cụm 1** | **Chỉ Cụm 1** dùng để test Đổi email, Đổi mật khẩu, Đăng xuất và Tự xóa tài khoản (`UC-15`) — tuyệt đối không đổi mật khẩu tài khoản seed chung |
| **Tài khoản Chờ duyệt / Bị khóa** | Tạo mới chưa duyệt hoặc khóa thử | Tự đặt | **Cụm 1** *(+ mượn xem UI bị khóa ở Cụm 3)* | Dùng để kiểm tra `RestrictedAccountNotice`, trạng thái mờ tab trên `BottomNavBar` và chặn thao tác |
| **Người bán mẫu (`an.seller`)** | `an.seller@gm.uit.edu.vn` | `DormDemo!2026` | **Cụm 2, 3, 4, 5** | Cụm 2 tự tạo kho/tin mới riêng; Cụm 4 tạo đơn giữ chỗ mới trên tin công khai; Cụm 5 dùng **6 giao dịch mẫu** có sẵn (xem mục 4.5) |
| **Người mua mẫu (`binh.buyer`)** | `binh.buyer@gm.uit.edu.vn` | `DormDemo!2026` | **Cụm 3, 4, 5** | Dùng để duyệt sàn, chat trả giá, gửi yêu cầu giữ chỗ mới (Cụm 4) và nhập OTP / đánh giá trên các đơn mẫu (Cụm 5) |
| **Khách vãng lai (Chưa đăng nhập)** | Không đăng nhập | — | **Cụm 3** | Kiểm tra màn Khám phá, Xem chi tiết tin công khai và nút CTA yêu cầu đăng nhập |

---

## 2. Bảng Tổng quan Phân công 5 Cụm (Phủ 100% 20 Màn hình Mobile)

| Cụm | Thành viên phụ trách | Mạch trải nghiệm (User Journey) | Các màn hình Mobile (`RootStack`) | Thành phần UI / BottomSheet / Modal trọng tâm | Số màn |
|---|---|---|---|---|---|
| **Cụm 1** | *(Điền tên 1)* | **Định danh, Hồ sơ Cá nhân, Cài đặt & Khung Phân quyền** (`UC-01..05, 07, 08, 15`) | `Login`, `AuthFlow` (4 chế độ: `register`, `verify`, `reset`, `change`), `Profile`, `Settings` | `AuthUI` (`AuthScreen`, `Field`, `PasswordField`, `Steps`, `Notice`, `Action`), `BottomNavBar` (5 tab + khóa theo quyền), `RestrictedAccountNotice`, Hero Terracotta & Chọn ảnh thẻ SV | **4 màn** *(+ toàn bộ luồng auth & shell)* |
| **Cụm 2** | *(Điền tên 2)* | **Kho đồ Cá nhân & Studio Tin đăng Người bán** (`UC-09, 10, 17, 18`) | `InventoryList`, `InventoryDetail`, `InventoryForm` (`create`/`edit`), `CreateListing`, `EditListing`, `MyListings` | `ListingFormContent`, `InventoryPickerSection`, `ListingImageManager` (chụp/chọn/URL), `QuotaMeter`, `UnderlineTabs`, `ActionSheet`, `SwitchRow` | **6 màn** *(cùng 1 luồng Seller)* |
| **Cụm 3** | *(Điền tên 3)* | **Khám phá Sàn, Tìm kiếm/Lọc ĐHQG-HCM & Chi tiết Tin** (`UC-19, 20` *+ `UC-35, 36` nếu ghép P2-06*) | `Listings`, `Listing` *(+ `Report` nếu ghép `feat/tnguyen-p2-06`)* | Zone `BottomSheet`, Hero Carousel (3 slide), `ListingFilterBar` + Filter `BottomSheet`, `ListingCard` (Grid 2 cột ↔ List), Lightbox ảnh toàn màn hình, `ActionSheet` chủ tin, Sticky Bottom CTA (4 ngữ cảnh), `FilterLoosenSuggestion` | **2 đại màn hình** *(~4.100 dòng TSX + nhiều Sheet/Modal)* |
| **Cụm 4** | *(Điền tên 4)* | **Nhắn tin Thương lượng giá, Giữ chỗ & Hẹn lịch Trước giao** (`UC-21..26`) | `Conversations`, `Chat`, `ReservationRequest`, `Orders`, `OrderDetail` *(giai đoạn `YEU_CAU` → `DA_CHAP_NHAN` → `DANG_GIAO`)* | Bong bóng chat & Thẻ trả giá 4 trạng thái, `OrderProgressStepper`, `CollapsibleAlert`, `SegmentedControl`, **4 `BottomSheet`** trên `OrderDetail` (Đề xuất lịch hẹn + `QUICK_MEETING_LOCATIONS`, Từ chối giữ chỗ, Hủy trước giao, Từ chối lịch hẹn) | **5 màn** *(liên hoàn Chat → Giữ chỗ → Hẹn giao)* |
| **Cụm 5** | *(Điền tên 5)* | **Bàn giao Ảnh + OTP, Hủy sau giao, Tranh chấp & Đánh giá Sao** (`UC-27..32` *+ `UC-33` nếu ghép P3-05*) | `Transactions`, `TransactionDetail`, `SellerReviews`, phân khu `OrderDisputeSection` & `OrderReviewSection` trên `OrderDetail` *(+ `MyReviews`, `ReviewComplaint` nếu ghép P3-05)* | `TransactionStepper`, `Skeleton`, `HandoverPhotoUploader`, `HandoverProofCard`, `OtpCodeInput` (6 ô), `CountdownPill`, `CancelRequestSheet`, `CancelConsentCard`, `TransactionTimeline`, `Toast`, `ReviewFormSheet`, `DeleteReviewSheet`, `ReviewEvidenceManager`, `ReviewEvidenceLightbox`, `StarRatingRow` | **3 màn + 2 phân khu lớn** *(~5.700 dòng TSX + 6 đơn seed)* |

---

## 3. Bảng Cảnh báo 5 "Điểm nóng Lệch chuẩn UI/UX" Cần Soi Kỹ

Qua đối chiếu mã nguồn giao diện hiện tại trong [`theme.ts`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/theme.ts) và từng màn hình, có 5 điểm dễ bị lệch tông hoặc gây khựng trải nghiệm mà 5 bạn cần kiểm tra kỹ nhất:

| STT | Điểm nóng cần soi | Cụm chịu trách nhiệm chính | Vị trí phát hiện trong code | Câu hỏi kiểm chứng UX/UI |
|---|---|---|---|---|
| **1** | **Độ vênh bố cục giữa `Profile` và cụm `Login`/`AuthFlow`/`Settings`** | **Cụm 1** | `ProfileScreen` dùng Hero Terracotta toàn màn hình + `SegmentedControl`, trong khi `LoginScreen`, `AuthFlowScreen`, `SettingsScreen` dùng bố cục thẻ `AuthScreen` của [`AuthUI.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/components/AuthUI.tsx) và `SettingsScreen` không có `BottomNavBar` | Chuyển từ `Profile` → `Settings` → `AuthFlow (change)`: kích thước chữ, bo góc, padding, màu nút và cảm giác điều hướng có mượt và đồng nhất không? |
| **2** | **Độ vênh thế hệ UI giữa `Listing` và cụm `Chat` / `Conversations`** | **Cụm 3 ↔ Cụm 4** | [`ConversationsScreen.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/screens/ConversationsScreen.tsx) & [`ChatScreen.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/screens/ChatScreen.tsx) vẫn dùng token cũ (`colors`, `space`, `radius`), `SafeAreaView` cũ của `react-native` và mã màu cứng (`#e6f4ea`, `#f1f3f4`, `#fef7e0`, `#e8f0fe`, `#f3e8fd`) | Khi bấm *"Nhắn tin / Trả giá"* từ `ListingScreen` vào `ChatScreen` rồi qua `ReservationRequestScreen`, giao diện có bị "tụt đời" (khác font, khác bo góc input, khác màu badge, lệch tai thỏ) không? |
| **3** | **Pha trộn component cũ–mới ở form Kho đồ vs Tin đăng** | **Cụm 2** | [`InventoryFormScreen.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/screens/InventoryFormScreen.tsx) & [`InventoryDetailScreen.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/screens/InventoryDetailScreen.tsx) dùng `Field`/`Action` (`AuthUI`) ghép cùng `SectionHeading`/`InlineBanner`, khác với `FormField` & nút tùy biến trong [`ListingFormContent.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/components/ListingFormContent.tsx) | Đặt `InventoryForm` cạnh `CreateListing`: chiều cao ô nhập, màu viền khi focus, kiểu hiển thị lỗi và nút Submit ở đáy màn hình có thống nhất không? |
| **4** | **Trùng tên màn hình giữa `Orders` và `Transactions`** | **Cụm 4 ↔ Cụm 5** | Trong [`AppNavigator.tsx`](file:///d:/UIT/SE100/Project/dorm-trading-platform/mobile/src/navigation/AppNavigator.tsx), cả `Orders` và `Transactions` đều mang tiêu đề `"Giao dịch của tôi"`, cả `OrderDetail` và `TransactionDetail` đều mang tiêu đề `"Chi tiết giao dịch"`, dùng 2 thanh tiến trình riêng (`OrderProgressStepper` vs `TransactionStepper`) | Người dùng đi từ `Profile` vào *"Giữ chỗ & lịch hẹn"* (`Orders`) và *"Giao dịch của tôi"* (`Transactions`), hoặc bấm CTA từ `TransactionDetail` nhảy sang `OrderDetail` để đánh giá/tranh chấp có bị rối không biết mình đang ở đâu không? |
| **5** | **Tràn lưới, Sticky CTA & Bàn phím ảo trên màn hình nhỏ** | **Tất cả 5 cụm** | `ListingCard` (Grid 2 cột), Sticky Bottom Bar (`Listing`, `ReservationRequest`, `OrderDetail`, `TransactionDetail`), bàn phím che nút ở form dài (`AuthFlow`, `CreateListing`, `Chat`, `ReviewFormSheet`) | Trên màn hình nhỏ (`360–375px`), thẻ Grid cạnh nhau có bị lệch chiều cao khi tiêu đề/giá/khu vực dài không? Sticky bar có đè nội dung cuối danh sách hoặc thanh Home ảo đáy máy không? |

---

## 4. Checklist Test Chi tiết Từng Cụm (Dùng trực tiếp để tích & ghi lỗi)

### 4.1. Cụm 1 — Định danh, Hồ sơ Sinh viên, Cài đặt & Phân quyền (Người 1)

| Mã | Màn hình / Thành phần | Kịch bản thao tác & Trạng thái cần mở xem | Điểm soi UI/UX (Đẹp · Hợp lý · Nhất quán) | Kết quả |
|---|---|---|---|---|
| **C1-01** | `LoginScreen` | Mở từ nút `Đăng nhập` ở `BottomNavBar` hoặc từ `Listing`. Thử đăng nhập thiếu/sai định dạng, sai mật khẩu, tài khoản `BI_KHOA` (xem `RestrictedAccountNotice`), và đăng nhập thành công. | Ô mật khẩu có nút ẩn/hiện dễ bấm; nút `Quên mật khẩu`, `Đăng ký`, `Gửi lại xác minh email`, `Tiếp tục xem mặt hàng` phân cấp chính/phụ rõ ràng; bàn phím không che nút `Đăng nhập`. | [ ] Đạt / Lỗi: |
| **C1-02** | `AuthFlowScreen` (`register` & `verify`) | Tạo tài khoản mới (email đúng miền trường, tên, MSSV, mật khẩu), qua bước nhập OTP 6 số từ Maildev; thử bấm `Gửi lại mã` khi đang đếm ngược và khi hết thời gian chờ. | Thanh tiến trình `Steps` rõ bước hiện tại; đồng hồ đếm ngược hiển thị dễ đọc; thông báo thành công/lỗi không chứa mã lỗi kỹ thuật (`API 4xx/5xx`). | [ ] Đạt / Lỗi: |
| **C1-03** | `AuthFlowScreen` (`reset` & `change`) | Thử luồng `Quên mật khẩu` từ màn Login và `Đổi mật khẩu` từ màn Settings; thử nhập mật khẩu xác nhận không khớp. | Thông báo tự động đăng xuất các phiên sau đổi mật khẩu rõ ràng; bố cục nhất quán với màn Đăng ký. | [ ] Đạt / Lỗi: |
| **C1-04** | `ProfileScreen` (Chế độ Xem & Các trạng thái TK) | Mở `Profile` lần lượt với 3 trạng thái: (1) `CHO_KICH_HOAT` (chưa xác minh email / chờ duyệt / bị từ chối có lý do), (2) `HOAT_DONG` (đủ điểm uy tín, hạn mức tin, 6 lối tắt & xem trước đánh giá nhận được), (3) `BI_KHOA` (chỉ có lối tắt xem lại `Giao dịch của tôi` chỉ đọc). | Header Terracotta không đè lên tai thỏ/StatusBar (`light`); chữ cái đầu avatar cân giữa; 2 ô `Điểm uy tín` & `Hạn mức tin` cân đối; danh sách lối tắt (`Giao dịch của tôi`, `Tin của tôi`, `Kho đồ`, `Giữ chỗ & lịch hẹn`, `Đánh giá nhận được`, `Cài đặt`) gọn, dễ quét mắt. | [ ] Đạt / Lỗi: |
| **C1-05** | `ProfileScreen` (Chế độ Chỉnh sửa & Ảnh thẻ SV) | Bấm sửa hồ sơ: thử chỉ đổi SĐT (lưu ngay) vs đổi MSSV/Ngành/Niên khóa (`DANG_HOC` ↔ `DA_TOT_NGHIEP`) vs tải ảnh thẻ SV (thử ảnh hợp lệ, ảnh > 5MB, file sai định dạng). | `SegmentedControl` chọn tình trạng học tập mượt; khung xem trước ảnh thẻ SV (`resizeMode="contain"`) không làm méo hay mất góc MSSV; gợi ý dưới trường ghi rõ trường nào làm hồ sơ quay lại chờ duyệt. | [ ] Đạt / Lỗi: |
| **C1-06** | `SettingsScreen` | Vào từ `Profile`: thử đổi email (kiểm OTP, hủy giữa chừng), đổi mật khẩu, đăng xuất, và luồng **Xóa tài khoản (`UC-15`)** ở cả 2 ca: (a) bị chặn `409` do còn giao dịch, (b) xác nhận 2 bước xóa thành công. | So sánh trực tiếp với `ProfileScreen` (độ đồng bộ phong cách thẻ, nút đỏ `destructive`, khoảng cách cuộn xuống cuối màn hình); nút Xác nhận xóa và Hủy đủ xa/rõ để tránh bấm nhầm. | [ ] Đạt / Lỗi: |
| **C1-07** | `BottomNavBar` & `RestrictedAccountNotice` | Kiểm tra thanh đáy trên tất cả màn hình chính ở 3 vai trò: Khách, Thành viên chờ duyệt/bị khóa (tab `Kho đồ`, `Đăng tin`, `Tin của tôi` mờ & khóa bấm), Thành viên hoạt động. | Nút tròn nổi `+ Đăng tin` ở giữa cân đối, không che nội dung phía trên; khoảng đệm đáy máy (`insets.bottom`) chuẩn trên cả Android có 3 nút điều hướng và máy tai thỏ/gestures. | [ ] Đạt / Lỗi: |

---

### 4.2. Cụm 2 — Kho đồ Cá nhân & Studio Tin đăng Người bán (Người 2)

| Mã | Màn hình / Thành phần | Kịch bản thao tác & Trạng thái cần mở xem | Điểm soi UI/UX (Đẹp · Hợp lý · Nhất quán) | Kết quả |
|---|---|---|---|---|
| **C2-01** | `InventoryListScreen` | Mở từ `BottomNavBar` (`Kho đồ`) và từ `Profile`: lọc qua từng trạng thái (`Tất cả`, `Khả dụng`, `Đang giữ`, `Đã chuyển giao`), kéo làm mới, kiểm tra `EmptyState` khi lọc trống. | Badge trạng thái (`Khả dụng` xanh / `Đang giữ` vàng / `Đã chuyển giao` xám) dễ phân biệt; ảnh thumbnail vuông bo góc đều; nút thêm đồ mới `+` dễ thấy và dễ với ngón tay. | [ ] Đạt / Lỗi: |
| **C2-02** | `InventoryFormScreen` (`create` & `edit`) | Thêm đồ vật mới (tên, tình trạng, ảnh từ Thư viện / Chụp ảnh / Dán URL); mở lại ở chế độ Sửa cho đồ khả dụng và thử mở cho đồ đang `DANG_GIU` (kiểm tra banner khóa sửa). | Bố cục form khi mở bàn phím không che ô `Tình trạng` hoặc nút `Lưu`; danh sách ảnh xem trước xóa/thêm mượt; thông báo lỗi validate đặt đúng vị trí dễ thấy (tự cuộn lên đầu nếu lỗi). | [ ] Đạt / Lỗi: |
| **C2-03** | `InventoryDetailScreen` | Xem đồ vật nhiều ảnh (lướt gallery + bộ đếm `1/N`), xem danh sách tin đăng đang liên kết, thử nút Sửa / Xóa (bị khóa khi đồ đang giữ hoặc đang gắn tin), bấm CTA *"Đăng bán đồ vật này"* (`preselectedItemId`). | Nút sticky dưới đáy (`Sửa`, `Xóa`, `Đăng bán`) chia tỷ lệ hợp lý, không bị nhảy dòng chữ khi tên nút dài; danh sách tin liên kết bấm vào chuyển mượt. | [ ] Đạt / Lỗi: |
| **C2-04** | `CreateListingScreen` & `ListingFormContent` | Tạo đủ **4 biến thể tin**: (1) Bán lẻ có giá, (2) Bán Combo ($\ge 2$ đồ từ kho), (3) Cho tặng miễn phí (`0đ` / bật `SwitchRow` miễn phí), (4) Giáo trình (mở thêm trường Mã môn, Tên môn, Tác giả). Thử tạo khi gần/đạt trần `QuotaMeter` hoặc bị lỗi `QUOTA_EXCEEDED`. | Thứ tự các khối nhập liệu hợp lý; `InventoryPickerSection` chọn 1 hoặc nhiều món rõ ràng (có trạng thái đã chọn `preselectedItemId`); ẩn/hiện trường giá `0đ` và thông tin giáo trình không làm giật màn hình; `ListingImageManager` kéo/xóa/chọn ảnh bìa trực quan. | [ ] Đạt / Lỗi: |
| **C2-05** | `EditListingScreen` | Sửa một tin `CONG_KHAI` / `NHAP` / `DA_RUT`; mở một tin đang `GIU_CHO` hoặc `AN` để kiểm tra chế độ chỉ đọc (`getReadOnlyReason`); mô phỏng lỗi xung đột `409 VERSION_CONFLICT` xem banner tải lại. | Banner lý do không được sửa hiển thị trang trọng, dễ hiểu; giữ nguyên được ảnh và đồ vật cũ khi vào form Sửa. | [ ] Đạt / Lỗi: |
| **C2-06** | `MyListingsScreen` | Xem `QuotaMeter` (đếm số tin đang mở / hạn mức, đổi màu cảnh báo khi sắp đầy), chuyển lần lượt toàn bộ tab `UnderlineTabs` (`Tất cả`, `Đang hiển thị`, `Đang giữ chỗ`, `Đã rút`, `Hết hạn`, `Đã kết thúc`), mở `ActionSheet` thử từng thao tác: Xem, Sửa, Rút tin, Công khai / Đăng lại, Gia hạn, Xóa tin. | Thanh `UnderlineTabs` cuộn ngang không bị cắt mất chữ tab cuối; thanh `QuotaMeter` thẳng hàng, đẹp; `ActionSheet` phân biệt rõ thao tác bình thường vs thao tác nguy hiểm (`Xóa tin` màu đỏ) và có hộp thoại xác nhận trước khi Rút/Xóa. | [ ] Đạt / Lỗi: |

---

### 4.3. Cụm 3 — Khám phá Sàn, Tìm kiếm/Lọc ĐHQG-HCM & Chi tiết Tin (Người 3)

| Mã | Màn hình / Thành phần | Kịch bản thao tác & Trạng thái cần mở xem | Điểm soi UI/UX (Đẹp · Hợp lý · Nhất quán) | Kết quả |
|---|---|---|---|---|
| **C3-01** | `ListingsScreen` (Header, Khu vực & Hero) | Mở màn đầu tiên của app: kiểm tra Header Terracotta, bấm pill chọn Khu vực mở Zone `BottomSheet` (3 nhóm: KTX ĐHQG-HCM, Trường thành viên, Lân cận), vuốt 3 slide Hero Carousel và bấm CTA trên từng slide (`Xem giáo trình`, `Khám phá 0đ`, `Xem bộ Combo`). | Chữ trắng trên nền Terracotta & 3 nền Hero (Espresso, Emerald, Terracotta) đủ độ tương phản; chấm chỉ báo slide khớp vị trí vuốt; bấm CTA trên Hero áp dụng đúng bộ lọc và cập nhật danh sách ngay. | [ ] Đạt / Lỗi: |
| **C3-02** | `ListingsScreen` (Tìm kiếm, Bộ lọc & Trạng thái trống) | Gõ từ khóa tìm kiếm (có nút xóa nhanh), mở Filter `BottomSheet` từ `ListingFilterBar` (chọn danh mục cha/con, khoảng giá, hình thức Bán lẻ/Combo/0đ, sắp xếp), thử tổ hợp lọc không ra kết quả. | Chip bộ lọc đang bật hiển thị số lượng đếm rõ ràng, bấm xóa từng filter nhanh; khi rỗng kết quả, `EmptyState` hiển thị gợi ý nới bộ lọc (`FilterLoosenSuggestion`) hợp lý và nút đặt lại bộ lọc hoạt động ngay. | [ ] Đạt / Lỗi: |
| **C3-03** | `ListingCard` (Grid 2 cột ↔ List & Tải thêm) | Đổi qua lại giữa chế độ Lưới 2 cột và Danh sách; cuộn xuống để kích hoạt `loadMore` và kéo xuống làm mới (`RefreshControl`); test với tin tên dài 3–4 dòng, tin `0đ`, tin `Combo`, tin giá hàng triệu (`1.500.000 ₫`). | Hai thẻ cùng hàng trong Grid 2 cột **bằng chiều cao nhau**, ảnh không méo, nhãn `Miễn phí 0đ` / `Combo` không đè lên giá hay tên khu vực; skeleton/spinner tải thêm cuối danh sách gọn. | [ ] Đạt / Lỗi: |
| **C3-04** | `ListingScreen` (Gallery, Thông tin & Sticky CTA 4 ngữ cảnh) | Mở chi tiết tin từ danh sách: vuốt ảnh + bấm mở Modal phóng to toàn màn hình (đóng/chuyển ảnh), đọc mục Đồ vật thành phần (combo), thông tin Giáo trình, thẻ Người bán + link xem `SellerReviews`. Kiểm tra thanh CTA đáy dưới 4 vai trò: (1) Khách, (2) TK chờ duyệt/bị khóa, (3) Người mua hoạt động (`Nhắn tin`, `Trả giá`, `Đặt giữ chỗ`), (4) Chính chủ tin (`Sửa`, `Rút tin`, `Xem yêu cầu giữ chỗ`, `Menu 3 chấm`). | Ảnh gallery không bị cắt chữ ở bộ đếm; nút quay lại/chia sẻ/báo cáo nổi trên ảnh rõ ràng trên cả ảnh nền sáng lẫn nền tối; Sticky CTA đáy không che mất phần nội dung cuối trang; các nút trong 4 ngữ cảnh thẳng hàng, không bị rớt chữ 2 dòng xấu. | [ ] Đạt / Lỗi: |
| *(Bổ sung)* | `ReportScreen` *(nếu ghép `feat/tnguyen-p2-06`)* | Bấm nút Báo cáo trên `ListingScreen` (báo cáo tin đăng hoặc báo cáo người bán): chọn lý do, nhập mô tả, đính kèm ảnh bằng chứng, gửi báo cáo. | Form báo cáo đồng bộ token với `theme.ts`, nút gửi khóa khi đang tải, hiện thông báo thành công rõ ràng. | [ ] Đạt / Lỗi: |

---

### 4.4. Cụm 4 — Nhắn tin Thương lượng giá, Giữ chỗ & Hẹn lịch Trước giao (Người 4)

| Mã | Màn hình / Thành phần | Kịch bản thao tác & Trạng thái cần mở xem | Điểm soi UI/UX (Đẹp · Hợp lý · Nhất quán) | Kết quả |
|---|---|---|---|---|
| **C4-01** | `ConversationsScreen` | Mở Hộp thư từ `ListingScreen` hoặc `Profile`: kiểm tra danh sách hội thoại (vai trò Người mua / Người bán, giá niêm yết vs giá đề nghị, trạng thái thương lượng, tin nhắn cuối, thời gian), kéo làm mới và trạng thái hộp thư trống. | Soi kỹ các badge (`badgeBuyer`, `badgeSeller`, `badgeSuccess`, `badgePending`) — có hài hòa với bảng màu Editorial của `Listings` không; tên tin đăng/người đối diện dài có tràn thẻ không. | [ ] Đạt / Lỗi: |
| **C4-02** | `ChatScreen` (Tin nhắn & Thương lượng giá) | Vào từ nút `Nhắn tin` và nút `Trả giá` (`autoOpenOffer`) trên `ListingScreen`: gửi tin nhắn thường (xem trạng thái đang gửi/lỗi gửi lại); gửi đề nghị giá (thử giá âm, `0đ`, dấu chấm/phẩy, cao hơn giá gốc, hợp lệ); đổi sang TK đối phương để **Đồng ý / Từ chối / Đề nghị giá lại**; kiểm tra banner khóa thương lượng (tin `0đ`, tin đã `GIU_CHO`, đối phương bị khóa); bấm nút chuyển sang `ReservationRequest` khi đã chốt giá. | **Soi kỹ độ lệch UI:** Nền khung chat, bong bóng tin nhắn, khung nhập tin nhắn và thẻ trả giá (`offerCard`) khi đi từ `ListingScreen` vào có khớp cảm giác hiện đại không; khi bật bàn phím ảo, khung nhập tin nhắn và form đề nghị giá có trượt lên mượt mà không che tin nhắn cuối. | [ ] Đạt / Lỗi: |
| **C4-03** | `ReservationRequestScreen` | Vào từ `ListingScreen` hoặc `ChatScreen` (có `agreedPriceVnd`): kiểm tra thẻ tóm tắt tin & giá thỏa thuận, bấm chọn preset thời gian (`Ngày mai 10:00`, `18:00`, ...), chọn chip địa điểm `QUICK_MEETING_LOCATIONS` hoặc nhập tự do, nhập ghi chú, bấm Gửi yêu cầu giữ chỗ (và thử lỗi khi tin vừa bị giữ bởi người khác). | Thẻ giá hiển thị đúng giá chốt (nếu từ Chat qua); các chip địa điểm KTX/UIT bấm vừa ngón tay, đổi trạng thái active rõ ràng; nút Sticky ở đáy không che ô ghi chú khi gõ. | [ ] Đạt / Lỗi: |
| **C4-04** | `OrdersScreen` | Mở `Orders` từ `Profile` (`Giữ chỗ & lịch hẹn`): thử `CollapsibleAlert` thông báo đơn (xem 3 thông báo → mở rộng tất cả → đánh dấu đã đọc), chuyển `SegmentedControl` (`Tất cả` / `Tôi mua` / `Tôi bán`), trượt các tab trạng thái (`Yêu cầu`, `Chờ xác nhận`, `Đang giữ chỗ`, `Đang giao`, ...), thử lọc theo `listingId` từ tin của tôi. | Kiểm tra tiêu đề `"Giao dịch của tôi"` (giống hệt `TransactionsScreen`) có dễ nhầm không; `SegmentedControl` mượt; thẻ đơn hàng hiển thị đủ tên món, vai trò Mua/Bán, giá, giờ hẹn và trạng thái không bị rối mắt. | [ ] Đạt / Lỗi: |
| **C4-05** | `OrderDetailScreen` (Trước khi báo đã giao: `YEU_CAU` → `DA_CHAP_NHAN` → `DANG_GIAO`) | Đi trọn 2 vai trò trên **1 đơn mới tạo**: (1) Xem `OrderProgressStepper` & thông tin đối phương; (2) Người bán mở `BottomSheet` **Từ chối giữ chỗ** (xem danh sách lý do) hoặc bấm **Chấp nhận giữ chỗ**; (3) Mở **4 `BottomSheet` lịch hẹn**: Đề xuất lịch hẹn mới, Xác nhận lịch hẹn, Từ chối lịch hẹn (kể cả khi đề xuất quá hạn), Hủy giữ chỗ trước khi giao; (4) Người bán bấm **Bắt đầu giao** chuyển sang `DANG_GIAO`. | Thanh `OrderProgressStepper` thể hiện bước hiện tại/hoàn thành/hủy dễ hiểu; 4 `BottomSheet` mở/đóng mượt, chip chọn lý do/địa điểm gọn, bàn phím không che nút xác nhận trong Sheet; khi chuyển sang `DANG_GIAO`, lối dẫn sang màn Bàn giao (`TransactionDetail`) có rõ ràng không. | [ ] Đạt / Lỗi: |

---

### 4.5. Cụm 5 — Bàn giao Ảnh + OTP, Hủy sau giao, Tranh chấp & Đánh giá Sao (Người 5)

> **Mẹo test nhanh cho Cụm 5:** Chỉ cần bật backend với Demo Seeder là trong máy có sẵn **6 giao dịch mẫu** tương ứng 6 trạng thái bên dưới — test lần lượt từ trên xuống mà không cần tạo lại đơn từ đầu:
>
> | Giao dịch mẫu có sẵn trong `DemoHandoverDataSeeder` | Trạng thái | Dùng để test ngay hạng mục |
> |---|---|---|
> | 1. *Đèn bàn học chống cận Rạng Đông* (`120.000đ`) | `DANG_GIAO` | **C5-02** (Người bán `an.seller` chụp/tải ảnh bàn giao + ghi chú) |
> | 2. *Combo 2 giáo trình SE100 + Cấu trúc dữ liệu* (`0đ`) | `DANG_GIAO` | **C5-02** (Combo `0đ` vẫn bắt buộc ảnh + OTP + checklist đồ trong combo) |
> | 3. *Quạt đứng Senko 5 cánh* (`180.000đ`) | `CHO_XAC_NHAN` (kèm ảnh + OTP 10 phút) | **C5-03** (Người mua `binh.buyer` xem ảnh, nhập OTP đúng/sai, đếm ngược, xin cấp lại) |
> | 4. *Bàn học gấp gỗ sồi* (`95.000đ`) | `CHO_XAC_NHAN` + đang có yêu cầu hủy từ Người mua | **C5-04** (Người bán `an.seller` xem `CancelConsentCard` → Đồng ý hoặc Từ chối hủy) |
> | 5. *Combo 3 móc áo + sào phơi đồ inox* (`75.000đ`) | `CHO_XU_LY` (`CANCEL_DISPUTE`) | **C5-05** (`OrderDisputeSection`: bằng chứng tranh chấp & đồng ý hủy muộn) |
> | 6. *Ấm đun siêu tốc Sunhouse 1.8L* (`110.000đ`) | `HOAN_TAT` | **C5-06** (`OrderReviewSection` → `OrderDetail`: viết/sửa/xóa đánh giá + `SellerReviews`) |

| Mã | Màn hình / Thành phần | Kịch bản thao tác & Trạng thái cần mở xem | Điểm soi UI/UX (Đẹp · Hợp lý · Nhất quán) | Kết quả |
|---|---|---|---|---|
| **C5-01** | `TransactionsScreen` | Mở từ `Profile` (`Giao dịch của tôi`): xem hiệu ứng `TransactionListSkeleton` khi tải; chuyển `SegmentedControl` (`Tất cả`, `Cần xử lý`, `Đang giao`, `Chờ xác nhận`, `Chờ kiểm duyệt`, `Hoàn tất`, `Đã hủy`) kèm số đếm trên tab; gõ tìm kiếm `?q=`; kéo làm mới. | Thẻ có nhãn *"Cần bạn thao tác"* (`needsViewerAction`) nổi bật hơn thẻ chờ thông thường; so sánh trải nghiệm danh sách này với `OrdersScreen` (Cụm 4) xem có bị trùng lặp/khó phân biệt mục đích không. | [ ] Đạt / Lỗi: |
| **C5-02** | `TransactionDetailScreen` (`DANG_GIAO` · Người bán báo đã giao) | Mở giao dịch #1 (đơn lẻ) và #2 (combo `0đ`) bằng `an.seller`: thử tích checklist từng món trong combo, mở `HandoverPhotoUploader` chụp ảnh hoặc chọn từ thư viện, nhập ghi chú bàn giao, mở hộp xác nhận gửi (`deliverConfirmOpen`), thử gửi khi chưa có ảnh (xem báo lỗi). | `TransactionDetailSkeleton` lúc mới vào mượt; ảnh preview trong `HandoverPhotoUploader` sắc nét, nút xóa ảnh dễ bấm; danh sách đồ trong combo tick chọn trực quan; `Toast` phản hồi sau khi báo giao hiển thị rõ, không che nút điều hướng. | [ ] Đạt / Lỗi: |
| **C5-03** | `TransactionDetailScreen` (`CHO_XAC_NHAN` · Ảnh + OTP 6 số + Đếm ngược 24h) | Mở giao dịch #3 bằng cả 2 vai trò: (a) `binh.buyer` xem ảnh `HandoverProofCard` + phóng to lightbox, xem mã OTP in-app (thử ẩn/hiện mã `hideInAppCode`), nhập `OtpCodeInput` 6 ô (gõ từng số, Backspace lùi ô, dán 6 số, nhập sai 1 lần xem hiệu ứng rung & `otpErrorMsg`, nhập đúng hoàn tất + haptic); (b) `an.seller` xem `CountdownPill` 10 phút OTP + đếm ngược tự chuyển 24h, thử bấm `Cấp lại OTP` khi mã hết hạn. | `OtpCodeInput` 6 ô vuông vắn, số căn giữa rõ trên màn hình nhỏ (`tabular-nums`); đồng hồ `CountdownPill` không bị nhảy chiều rộng khi số giây đổi; mã `inAppCode` của Người mua nổi bật nhưng không rối mắt; `TransactionTimeline` bên dưới trình bày rõ mốc thời gian. | [ ] Đạt / Lỗi: |
| **C5-04** | `TransactionDetailScreen` (`UC-28` Yêu cầu hủy sau báo giao) | Dùng giao dịch #3/#4: Người mua mở `CancelRequestSheet` chọn lý do & nhập ghi chú gửi hủy; Người bán xem `CancelConsentCard` (đọc lý do hủy, chọn **Đồng ý hủy** → `HUY` hoặc **Từ chối hủy** → chuyển sang `CHO_XU_LY`). | `CancelRequestSheet` trình bày danh sách lý do rõ ràng, nút gửi khóa khi đang xử lý; `CancelConsentCard` phân biệt rành mạch nút `Đồng ý hủy` vs `Từ chối`; chuyển từ `TransactionDetail` sang `OrderDetail` qua nút CTA ở đơn `CHO_XU_LY` / `HOAN_TAT` mượt mà. | [ ] Đạt / Lỗi: |
| **C5-05** | `OrderDisputeSection` (trên `OrderDetailScreen`) | Mở giao dịch #5 (`CHO_XU_LY`) từ nút CTA trên `TransactionDetail` hoặc từ `Orders`: xem lý do chuyển kiểm duyệt, hạn phản hồi, danh sách timeline tranh chấp, gửi bổ sung bằng chứng (`Review/Dispute` picker + ghi chú) và thử nút đồng ý hủy muộn (`UC-29 Alt 4`). | Khối `OrderDisputeSection` lồng trong `OrderDetailScreen` có bị quá dài hoặc trùng thông tin với phần trên của `OrderDetail` không; hạn đếm thời gian & tệp bằng chứng hiển thị dễ đọc; lỗi/thành công cập nhật ngay không cần thoát ra vào lại. | [ ] Đạt / Lỗi: |
| **C5-06** | `OrderReviewSection`, `ReviewFormSheet`, `DeleteReviewSheet` & `SellerReviewsScreen` | Mở giao dịch #6 (`HOAN_TAT`) bằng `binh.buyer`: bấm viết đánh giá (`ReviewFormSheet`) thử cả **4–5 sao** (đăng công khai ngay) và **1–3 sao** (bắt buộc tải ảnh bằng chứng qua `ReviewEvidenceManager`); bấm phóng to ảnh `ReviewEvidenceLightbox`; Sửa đánh giá; Xóa đánh giá (`DeleteReviewSheet`); cuối cùng mở `SellerReviewsScreen` (từ Profile Người bán hoặc `ListingScreen`) lọc từng tab `Tất cả`, `5 sao` → `1 sao`. | `StarRatingRow` dễ chọn từng sao bằng ngón tay; thông báo khi chọn `1–3 sao` (cần ảnh bằng chứng + chờ KDV duyệt) giải thích rõ ràng ngay trên sheet; `SellerReviewsScreen` thống kê điểm trung bình, số sao và thẻ nhận xét gọn đẹp, không vỡ khi nhận xét dài. | [ ] Đạt / Lỗi: |
| *(Bổ sung)* | `MyReviewsScreen` & `ReviewComplaintScreen` *(nếu ghép `feat/tnguyen-p3-05`)* | Vào bằng `an.seller`: xem đánh giá nhận được bị 1–3★ và gửi khiếu nại đánh giá kèm ảnh bằng chứng. | Giao diện thẻ khiếu nại và form đính kèm đồng nhất với `ReviewFormSheet` và `theme.ts`. | [ ] Đạt / Lỗi: |

---

## 5. Bảng Thước đo Thống nhất Toàn App (6 Tiêu chí Chấm điểm Chung)

Cả 5 thành viên dùng chung 6 thước đo dưới đây để đánh dấu lỗi UI/UX cho đồng bộ, tránh chấm theo cảm tính cá nhân:

| STT | Nhóm tiêu chí | Chuẩn cần đạt trên Mobile App | Ví dụ lỗi cần ghi lại ngay |
|---|---|---|---|
| **1** | **Bảng màu & Tương phản (`theme.ts`)** | Nền trang `paper (#FAF9F6)`, nền thẻ `white (#FFFFFF)`, nhấn `terracotta (#B54128)`, thành công `sage/emerald`, cảnh báo `amber`, nguy hiểm `brick`. Chữ trên nền sáng và chữ trắng trên nền tối Terracotta phải đọc rõ ngoài trời. | Nút hoặc badge dùng màu cứng lệch tông, chữ xám nhạt quá mờ trên nền kem, icon bị chìm màu trên ảnh sáng. |
| **2** | **Ngôn ngữ & Thuật ngữ tiếng Việt** | 100% nhãn hiển thị tiếng Việt tự nhiên; **tuyệt đối không lọt** mã enum (`CONG_KHAI`, `DANG_GIU`, `CHO_XAC_NHAN`, `HOAT_DONG`) hay chuỗi kỹ thuật (`API 400`, `Network request failed` thô). Tiền tệ thống nhất `120.000 ₫` / `Miễn phí 0đ`, ngày giờ `HH:mm dd/MM`. | Hiện nguyên chữ `DANG_GIAO` hoặc `CANCEL_DISPUTE` trên badge; chỗ ghi `0 đ` chỗ ghi `Miễn phí`; xưng hô lúc "bạn" lúc "người dùng". |
| **3** | **Đủ 4 trạng thái dữ liệu ở mọi màn** | Mọi màn hình đều phải đẹp và rõ ở cả 4 trạng thái: **(a) Đang tải** (`Skeleton`/`ActivityIndicator`), **(b) Trống** (`EmptyState` + nút gợi ý), **(c) Dữ liệu cực biên** (tên dài 80 ký tự, giá lớn, nhiều ảnh), **(d) Lỗi mạng/409** (banner lỗi + nút `Thử lại`, không làm mất dữ liệu vừa nhập). | Màn trống trắng trơn không có hướng dẫn; tên người dùng/tiêu đề tin dài đẩy văng badge ra khỏi mép màn hình; bấm Lưu lỗi làm reset trắng form. |
| **4** | **Vùng chạm, Cử chỉ & Phản hồi bấm** | Vùng chạm tối thiểu `44×44pt`; nút đang xử lý phải khóa (`busy`/`disabled`) tránh gửi 2 lần; kéo làm mới, vuốt đóng `BottomSheet`, lùi ô OTP hoạt động trơn tru. | Bấm nút Xóa/Gửi nhanh 2 lần tạo 2 request; chip lọc hoặc icon đóng modal quá nhỏ khó bấm trúng bằng ngón tay. |
| **5** | **Vùng an toàn (Safe Area) & Bàn phím ảo** | Header không đè lên tai thỏ/camera trước; Sticky Bottom Bar không bị thanh Home ảo đáy màn hình che; khi bật bàn phím ở mọi form, ô đang gõ và nút hành động chính vẫn nhìn thấy hoặc cuộn tới được. | Thanh tiêu đề sát mép pin/giờ; bàn phím che mất ô nhập giá trong `ChatScreen` hoặc nút `Lưu` trong `ReviewFormSheet`. |
| **6** | **Nhất quán giữa các màn chuyển tiếp** | Thanh tiêu đề trên cùng (`Header`), độ dày đường kẻ (`HairlineDivider`), kích thước ô nhập (`52pt`), bo góc (`14px`/`24px`) và kiểu hộp thoại xác nhận đồng đều giữa các cụm. | Đi từ `Listing` sang `Chat` hoặc `Profile` sang `Settings` bị đổi hẳn kiểu nút, đổi padding hoặc sai tên tiêu đề màn hình (`Orders` vs `Transactions`). |

---

## 6. Bảng Tổng hợp Lỗi & Góp ý UI/UX (5 Thành viên điền chung sau khi test)

Quy ước mức độ: **P1 (Vỡ khung / Chặn thao tác)** · **P2 (Lệch thiết kế / Sai thuật ngữ / Khó dùng)** · **P3 (Tinh chỉnh cho đẹp hơn)**.

| STT | Cụm | Màn hình / Thành phần | Mô tả lỗi hoặc điểm chưa hợp lý về UX/UI | Mức độ | Ảnh chụp / Video | Đề xuất chỉnh sửa |
|---|---|---|---|---|---|---|
| 1 | *(VD: Cụm 3)* | *(VD: `ChatScreen`)* | *(VD: Bảng màu thẻ trả giá và input chưa đồng bộ với `ListingScreen`)* | *P2* | *(Dán link ảnh)* | *(Chuyển sang dùng `FormField` & `StatusIndicator` trong `components/ui`)* |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |
