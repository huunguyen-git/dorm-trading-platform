# Test 08/12 — Bàn phím và Toast

Trạng thái: đã áp dụng (08/12/2026). Phạm vi: `mobile/`, Android.

## Bối cảnh

Hai nhóm lỗi khi dùng thử trên thiết bị thật (Android 16, SDK 36, 1080×2340, mật độ 450 → **2,8125 px/dp**):

- **#2 / #8 / #D3-2 — bàn phím.** Bàn phím che thanh nút dưới (`Lưu nháp` / `Công khai tin`) và cắt đáy ô nhập đang focus. Lần bấm **đầu tiên** vào ô nhập gần như không cuộn, các lần sau mới cuộn đúng.
- **#D3-9 — phản hồi tạm thời.** Ở `Kho đồ`, bấm `Sửa` trên đồ vật bị khóa hiện một `InlineBanner` cảnh báo: nằm trong luồng layout (đẩy danh sách xuống thay vì nổi trên nội dung), **không tự tắt** (chỉ có nút `Đã hiểu`), và **còn sống sau khi rời màn hình** rồi quay lại.

Nguyên nhân gốc của #D3-9 là ba lỗi cùng lúc: sai loại component (banner tĩnh cho thông báo tạm thời), thiếu bộ đếm thời gian, và `useFocusEffect` chỉ xóa `actionError` chứ không xóa `actionNotice`.

## Quyết định kỹ thuật

### 1. Né bàn phím thủ công bằng `height` + offset đo được

**Vấn đề.** App chạy edge-to-edge nên `adjustResize` không còn co cửa sổ. Android chỉ cuộn "vừa đủ lọt" ô nhập vào khung cuộn, không trừ phần thanh nút nằm dưới khung đó, nên đáy ô nhập luôn bị che. `keyboardVerticalOffset` cứng (`0`) lại sai khi có header native.

**Quyết định.** `KeyboardAvoidingView` dùng `behavior='height'` (khuyến nghị của RN cho Android) và `keyboardVerticalOffset` **đo tại runtime** bằng `measureInWindow` của shell, đo lại mỗi lần bàn phím hiện vì header native có thể đổi chiều cao. Sau đó `realignFocusedInput` đo **khối field** đang focus và đáy khung cuộn, rồi cuộn thêm đúng phần thiếu (`deficit`) — không dùng pixel cố định nên đổi máy, đổi cỡ chữ hay đổi header vẫn đúng.

### 2. Đo cả khối field, không chỉ ô nhập

**Vấn đề.** Đo riêng `TextInput` bỏ sót dòng lỗi/trợ giúp nằm dưới nó; dòng lỗi vẫn bị thanh nút che.

**Quyết định.** `focusedFieldRef` giữ **node khối field** (nhãn + ô nhập + dòng lỗi), không phải ô nhập. `handleFieldFocus` nhận node này từ `FormField`.

### 3. Ba nhịp đo thay vì một

**Vấn đề.** Trên Android, `keyboardDidShow` bắn **trước khi** cửa sổ co xong, nên đo ngay ra chiều cao cũ → `deficit = 0` → không cuộn. Đây chính là lý do "lần đầu bấm không được, lần 2 thì được": lần sau layout đã ở trạng thái cuối. Đo thêm bằng `onLayout` của `ScrollView` cũng hỏng vì listener đóng trên giá trị `keyboardVisible` cũ ở nhịp co lại đầu tiên.

**Quyết định.** `scheduleRealign` đo ở **ba mốc**: `requestAnimationFrame`, `setTimeout 120 ms`, `setTimeout 360 ms` (lần mở đầu tiên chậm hơn do IME vừa khởi động). `realignFocusedInput` tự bỏ qua khi `deficit <= 0` nên đo thừa không gây cuộn thêm. `onLayout` của `ScrollView` cũng gọi `scheduleRealign` nhưng **chỉ kiểm tra có field đang focus** (qua ref hoặc `TextInput.State.currentlyFocusedInput()`), không đọc state — nhờ vậy không phụ thuộc thứ tự sự kiện và stale closure không hủy được nhịp đo thật.

**Đã loại.** `scrollToEnd` (cuộn quá, che phần trên), `scrollResponderScrollNativeHandleToKeyboard` (không trừ được thanh nút), và một `keyboardVisibleRef` trung gian (không giải quyết thứ tự sự kiện).

### 4. `Toast` cho phản hồi tạm thời, `InlineBanner` cho lỗi bền

**Vấn đề.** Trộn hai loại phản hồi vào một component: thông báo "bạn không làm được việc này" là tạm thời, phải tự biến mất và nổi trên nội dung; còn lỗi tải/xóa thất bại là trạng thái bền của màn hình, phải nằm lại cho người dùng đọc.

**Quyết định.**

| Loại phản hồi | Component | Hành vi |
| --- | --- | --- |
| Tạm thời ("không có quyền", "đang được giữ chỗ") | `Toast` (`mobile/src/components/ui/Toast.tsx`) | Nổi trên nội dung, tự tắt sau `3400 ms`, có nút X, `accessibilityRole="alert"` cho `warning`/`danger` |
| Lỗi bền (tải thất bại, xóa thất bại) | `InlineBanner tone="danger"` | Nằm trong layout, không tự tắt |

### 5. State `Toast` phải mang `seq` và phải được xóa khi rời màn hình

**Vấn đề.** Nếu state chỉ là chuỗi, bấm cùng một lý do khóa hai lần sẽ không khởi động lại bộ đếm (giá trị không đổi → effect không chạy). Nếu không xóa khi blur, thông báo còn sống sang màn khác.

**Quyết định.** State là `{ message, tone, seq } | null`; mỗi lần thông báo tăng `seq` và truyền vào `triggerKey` của `Toast` để reset bộ đếm mà không remount. `useFocusEffect` đặt `setNotice(null)`, và `confirmDelete`/`performDelete` cũng xóa trước khi chuyển trạng thái. `bottomOffset` tính từ token theme (`bottomNav.height + max(insets.bottom, space[2]) + space[2]`), không viết số pixel.

### 6. Không thêm Toast cho màn chi tiết đồ vật

**Vấn đề.** `InventoryDetailScreen` có sẵn chuỗi `'Đồ vật đang gắn với tin đăng… không thể chỉnh sửa.'` và code tương tự, tưởng như thiếu Toast.

**Quyết định.** Không sửa. Các nút `Action` ở đó nhận `disabled` và truyền thẳng vào `Pressable disabled`, nên `onPress` **không bao giờ chạy** — các nhánh đó là dead code. Đã thử thêm Toast rồi hoàn nguyên toàn bộ (diff ròng bằng 0). Nếu sau này muốn nút bấm được và báo lý do, phải bỏ `disabled` **cùng lúc** với thêm Toast.

### 7. Danh sách chọn đồ vật có trần số dòng, mở dần bằng "Xem thêm"

**Vấn đề.** `InventoryPickerSection` nằm **bên trong** `ScrollView` của form đăng tin. `FlatList` lồng trong `ScrollView` cùng chiều cuộn sẽ cảnh báo `VirtualizedLists should never be nested`, nên picker phải render bằng `.map()`. Kho đồ dev có 32 món khả dụng; mỗi lần gõ từ khóa, toàn bộ danh sách dựng lại kèm ảnh.

**Quyết định.** `PICKER_PAGE_SIZE = 6` và chỉ `slice` một trang; phần còn lại mở dần bằng nút `Xem thêm N món` kèm nhãn `Đang hiện X/Y`. `useEffect` trên `[normalizedQuery]` (**không** có `items`) đưa `visibleCount` về trang đầu, để pull-to-refresh/tải lại kho không nuốt trạng thái "Xem thêm"; chỉ khi đổi từ khóa mới quay về trang đầu.

**Món không chọn được thì ẩn, không có nhóm "Không thể chọn".** Lỗi #6 kết luận giữ danh sách chỉ gồm món chọn được: `InventoryPickerSection` **ẩn hoàn toàn** `DANG_GIU`/`DA_CHUYEN_GIAO`, nên chúng cũng không nằm trong phép cắt trang. Ngoại lệ duy nhất: món đã gắn sẵn vào tin đang sửa vẫn hiện (kèm nhãn trạng thái) để người dùng còn bỏ chọn. Vì vậy trạng thái rỗng phải tính trên **số dòng thực sự render**: gõ đúng tên một món `DANG_GIU` sẽ ra `inventory-picker-search-empty`, không phải danh sách trắng. Khi cả hai điều kiện cùng đúng thì chỉ render một `EmptyState`, ưu tiên nhánh "không tìm thấy" (có từ khóa).

**Vì sao không `FlatList`.** Đổi cả form sang `FlatList` (một list duy nhất chứa mọi section) là refactor lớn, đổi toàn bộ logic `scheduleRealign`/`onLayout` của bàn phím — rủi ro cao hơn lợi ích. Cắt trang bằng state cục bộ là thay đổi một chỗ, không đụng tới các section khác.

## Kiểm chứng trên thiết bị thật

Thiết bị `RF8X5020P4L` (Android 16, SDK 36). Mọi số dưới đây đo bằng `System.Drawing` trên ảnh `screencap` và `uiautomator dump`, không phải ước lượng.

- **Toast nổi, không đẩy layout:** thẻ Toast chiếm `y 1604–1915`, `x 306–731` — nằm trên `BottomNavBar`, danh sách không bị đẩy.
- **Toast tự tắt:** `uiautomator dump` sau ~3,4 s không còn node Toast; ảnh chụp xác nhận.
- **Toast không sống qua điều hướng:** bấm khóa → chuyển tab → quay lại trong ~1,4 s, Toast đã mất **trước** mốc 3,4 s.
- **Cuộn đúng ngay lần bấm đầu:** ô `Điểm hẹn chi tiết` ở `y 1754`; **một** lần bấm đưa lên `y 1117` (cuộn 637 px). Đáy khối field `1224`, mép trên IME ≈ `1488` → còn **264 px ≈ 94 dp** khoảng trống; thanh `Lưu nháp` / `Công khai tin` ở `1358–1416` nằm trọn trên bàn phím.
- **Trần số dòng của picker (emulator MuMu Player, `x86_64`, Android 15, 720×1280, 240 dpi):** `Tạo tin đăng` hiện `Đang hiện 6/32` với đúng 6 dòng `inventory-picker-item-*`; bấm `Xem thêm` (`33–186 × 669–696`) → `Đang hiện 12/32`; gõ `do thi` → `Đang hiện 6/20` (reset về trang đầu).

## Hệ quả

- Mép trên IME **không cố định** (đo được `1488` ở một lượt, `1612` ở lượt khác, tùy bàn phím và gợi ý). Không được hard-code; mọi phép đo phải làm lại tại chỗ.
- `Onboarding` / bàn phím iOS chưa được kiểm — các số trên chỉ đúng cho Android.
- `Toast` **không** phải `Toast.makeText` của Android SDK (API native). Trong React Native không có API đó; component `Toast` của repo (Lucian #435) là tương đương trong app và là thứ đúng để dùng. Lỗi #D3-9 là **dùng sai component**, không phải thiếu tính năng.
- Timer thật không dùng được trong Jest (timeout 5 s đua với 3400 ms + animation) nên phần "tự tắt" kiểm bằng `jest.useFakeTimers()` + `jest.advanceTimersByTime(3400)`; phần "rời màn hình là dọn" kiểm bằng cleanup của `useFocusEffect`. Trên máy thật vẫn phải xác nhận lại bằng `uiautomator dump` vì fake timer không chứng minh được thời lượng hiển thị thực tế.
- `MyListingsScreen` vẫn dùng `InlineBanner tone="warning"` cho nhãn `locked-badge` của tin đang giữ chỗ. Đó là **nhãn bền gắn với item trong danh sách**, không phải phản hồi cho một lần bấm, nên giữ nguyên là đúng quy ước.
- APK phụ thuộc ABI: bản build cho `arm64-v8a` cài lên emulator `x86_64` sẽ văng ngay trong `MainApplication.onCreate` với `com.facebook.soloader.SoLoader` trong stack. Mỗi đích kiểm phải build lại với `-PreactNativeArchitectures=<abi>`; không được dùng chung một APK cho máy thật và emulator.
