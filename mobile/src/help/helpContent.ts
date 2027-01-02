import { translate } from '../i18n';
import type { AppIconName } from '../components/ui';

export type HelpCategoryId =
  | 'account'
  | 'listings'
  | 'chat'
  | 'handover'
  | 'reputation'
  | 'safety';

export type HelpRouteTarget =
  | 'Profile'
  | 'Settings'
  | 'Conversations'
  | 'Orders'
  | 'Transactions'
  | 'InventoryList'
  | 'MyListings'
  | 'VerifyEmail';

export interface HelpCategory {
  id: HelpCategoryId;
  label: string;
  icon: AppIconName;
}

export interface HelpArticle {
  id: string;
  category: HelpCategoryId;
  question: string;
  answer: string;
  keywords: string[];
  actionLabel?: string;
  actionTarget?: HelpRouteTarget;
}

export interface SupportScenario {
  id: string;
  title: string;
  icon: AppIconName;
  steps: string[];
  actionLabel: string;
  actionTarget: HelpRouteTarget;
}

export const HELP_CATEGORIES: HelpCategory[] = [
  { id: 'account', get label() { return translate('Tài khoản & Duyệt'); }, icon: 'user' },
  { id: 'listings', get label() { return translate('Kho đồ & Đăng tin'); }, icon: 'package' },
  { id: 'chat', get label() { return translate('Chat & Thương lượng'); }, icon: 'message-circle' },
  { id: 'handover', get label() { return translate('Giữ chỗ & Bàn giao'); }, icon: 'shopping-bag' },
  { id: 'reputation', get label() { return translate('Đánh giá & Uy tín'); }, icon: 'star' },
  { id: 'safety', get label() { return translate('An toàn & Tranh chấp'); }, icon: 'shield' },
];

export const HELP_ARTICLES: HelpArticle[] = [
  // 1. Tài khoản & Duyệt (5)
  {
    id: 'acc-activation',
    category: 'account',
    get question() { return translate('Điều kiện đăng ký và kích hoạt tài khoản UniPass là gì?'); },
    get answer() { return translate('Bạn cần đăng ký bằng họ tên thật, MSSV, email sinh viên thuộc miền .edu.vn và tải ảnh thẻ sinh viên để đối chiếu. Việc xác minh OTP email và duyệt hồ sơ là hai bước độc lập: tài khoản chỉ được giao dịch sau khi hoàn tất cả hai bước.'); },
    keywords: ['dang ky', 'kich hoat', 'edu.vn', 'mssv', 'the sinh vien', 'otp'],
    get actionLabel() { return translate('Mở hồ sơ của bạn'); },
    actionTarget: 'Profile',
  },
  {
    id: 'acc-pending-permissions',
    category: 'account',
    get question() { return translate('Tài khoản đang "Chờ duyệt" sử dụng được những chức năng nào?'); },
    get answer() { return translate('Khi đang chờ kiểm duyệt, bạn vẫn lướt xem các mặt hàng công khai, cập nhật hồ sơ, đổi ảnh đại diện và tải lại ảnh thẻ sinh viên. Các thao tác đăng bán, nhắn tin, giữ chỗ và bàn giao sẽ tự mở ngay khi hồ sơ được duyệt.'); },
    keywords: ['cho duyet', 'quyen', 'xem mat hang', 'chua duyet'],
    get actionLabel() { return translate('Kiểm tra trạng thái hồ sơ'); },
    actionTarget: 'Profile',
  },
  {
    id: 'acc-graduated',
    category: 'account',
    get question() { return translate('Đã tốt nghiệp có bị khóa tài khoản không?'); },
    get answer() { return translate('Không. Sinh viên đã tốt nghiệp vẫn tiếp tục sử dụng tài khoản bình thường bằng cách cập nhật tình trạng học tập sang "Đã tốt nghiệp" trong phần Cập nhật hồ sơ.'); },
    keywords: ['tot nghiep', 'cuu sinh vien', 'khoa tai khoan'],
    get actionLabel() { return translate('Cập nhật tình trạng học tập'); },
    actionTarget: 'Profile',
  },
  {
    id: 'acc-edit-rules',
    category: 'account',
    get question() { return translate('Thay đổi thông tin nào lưu ngay, thông tin nào phải chờ duyệt lại?'); },
    get answer() { return translate('Ảnh đại diện và số điện thoại được lưu và cập nhật ngay lập tức. Nếu bạn thay đổi họ tên, MSSV, trường/cơ sở/ngành/niên khóa hoặc tải ảnh thẻ sinh viên mới, hồ sơ sẽ chuyển lại trạng thái chờ kiểm duyệt.'); },
    keywords: ['sua ho so', 'doi so dien thoai', 'anh dai dien', 'duyet lai'],
    get actionLabel() { return translate('Cập nhật hồ sơ'); },
    actionTarget: 'Profile',
  },
  {
    id: 'acc-password-otp',
    category: 'account',
    get question() { return translate('Quy định mật khẩu, mã OTP và xử lý khi nhập sai nhiều lần?'); },
    get answer() { return translate('Mật khẩu dài 8–128 ký tự (cho phép khoảng trắng và tiếng Việt có dấu). Mã OTP email gồm 6 chữ số, có hiệu lực 5 phút, gửi lại sau 60 giây và tối đa 5 lần nhập sai mỗi mã. Nếu đăng nhập sai liên tiếp từ lần thứ 5, hệ thống chỉ tăng thời gian chờ tạm thời (tối đa 15 phút), không khóa vĩnh viễn.'); },
    keywords: ['mat khau', 'otp', 'sai mat khau', 'het han', 'gui lai ma'],
    get actionLabel() { return translate('Mở Cài đặt tài khoản'); },
    actionTarget: 'Settings',
  },

  // 2. Kho đồ & Đăng tin (4)
  {
    id: 'lst-inventory-first',
    category: 'listings',
    get question() { return translate('Vì sao phải thêm đồ vào Kho đồ cá nhân trước khi đăng tin?'); },
    get answer() { return translate('Kho đồ cá nhân giúp theo dõi trạng thái từng món đồ (Khả dụng / Đang giữ / Đã chuyển giao). Một đồ vật có thể gắn vào nhiều tin (ví dụ vừa đăng lẻ vừa ghép vào Bộ Combo), nhưng chỉ được giữ chỗ và bán đúng một lần duy nhất để tránh bán trùng.'); },
    keywords: ['kho do', 'do vat', 'dang tin', 'ban trung', 'combo'],
    get actionLabel() { return translate('Mở Kho đồ cá nhân'); },
    actionTarget: 'InventoryList',
  },
  {
    id: 'lst-quota',
    category: 'listings',
    get question() { return translate('Mỗi tài khoản được đăng tối đa bao nhiêu tin cùng lúc?'); },
    get answer() { return translate('Hạn mức tin đang mở và đang giữ chỗ là 5 tin khi điểm uy tín dưới 120, và tăng lên 10 tin khi điểm uy tín từ 120 trở lên. Tin nháp, chờ duyệt, ẩn, hết hạn hoặc đã hoàn tất không tính vào hạn mức. Nếu điểm giảm xuống dưới 120, tin đang mở không bị gỡ nhưng bạn sẽ không thể công khai thêm khi đang vượt hạn mức.'); },
    keywords: ['han muc', 'so luong tin', 'toi da', '120', '5 tin', '10 tin'],
    get actionLabel() { return translate('Xem Tin của tôi'); },
    actionTarget: 'MyListings',
  },
  {
    id: 'lst-expiry-renew',
    category: 'listings',
    get question() { return translate('Tin đăng công khai tồn tại bao lâu và làm sao để gia hạn?'); },
    get answer() { return translate('Tin đăng công khai tự động đóng sau 30 ngày. Hệ thống gửi nhắc nhở gia hạn trước 7 ngày để bạn gia hạn ngay trong mục Tin của tôi.'); },
    keywords: ['het han', 'gia han', '30 ngay', '7 ngay'],
    get actionLabel() { return translate('Quản lý Tin của tôi'); },
    actionTarget: 'MyListings',
  },
  {
    id: 'lst-types-images',
    category: 'listings',
    get question() { return translate('Phân biệt Tin lẻ, Bộ Combo, Cho tặng 0đ và quy chuẩn ảnh?'); },
    get answer() { return translate('Tin lẻ bán 1 đồ vật; Bộ Combo gom nhiều đồ vật bán nguyên bộ; Cho tặng 0đ bắt buộc đặt giá 0đ. Mỗi tin gồm 1–5 ảnh thực tế (JPEG, PNG hoặc WebP, tối đa 5MB/ảnh) và đều được kiểm duyệt trước khi hiển thị công khai.'); },
    keywords: ['tin le', 'combo', 'cho tang', '0d', 'anh', '5mb', 'duyet tin'],
  },

  // 3. Chat & Thương lượng (3)
  {
    id: 'chat-not-reserved',
    category: 'chat',
    get question() { return translate('Nhắn tin hoặc chốt giá trong Chat có tự động giữ hàng không?'); },
    get answer() { return translate('Chưa. Việc nhắn tin, gửi hoặc chấp nhận đề nghị giá trong Chat chỉ ghi nhận mức giá thỏa thuận. Đồ vật chỉ chính thức chuyển sang trạng thái Giữ chỗ khi người mua gửi yêu cầu giữ chỗ và người bán bấm Chấp nhận.'); },
    keywords: ['chat', 'thuong luong', 'de nghi gia', 'giu cho'],
    get actionLabel() { return translate('Mở Hộp thư Chat'); },
    actionTarget: 'Conversations',
  },
  {
    id: 'chat-dual-role',
    category: 'chat',
    get question() { return translate('Một tài khoản có thể vừa mua vừa bán trên UniPass không?'); },
    get answer() { return translate('Có. Mọi thành viên đã kích hoạt đều có thể đăng bán đồ của mình và đồng thời mua/nhận đồ từ sinh viên khác; vai trò người mua hoặc người bán được xác định linh hoạt theo từng giao dịch.'); },
    keywords: ['nguoi mua', 'nguoi ban', 'phan quyen', 'vua mua vua ban'],
  },
  {
    id: 'chat-blocked-send',
    category: 'chat',
    get question() { return translate('Tại sao tôi không gửi được tin nhắn hoặc đề nghị giá?'); },
    get answer() { return translate('Chức năng nhắn tin và thương lượng bị tạm khóa khi tài khoản của bạn chưa hoàn tất duyệt hồ sơ, đang bị khóa, hoặc tài khoản đối phương đang bị hạn chế giao dịch.'); },
    keywords: ['khong nhan tin duoc', 'bi chan', 'han che'],
    get actionLabel() { return translate('Mở Hộp thư Chat'); },
    actionTarget: 'Conversations',
  },

  // 4. Giữ chỗ & Bàn giao (5)
  {
    id: 'ho-flow',
    category: 'handover',
    get question() { return translate('Quy trình mua bán chuẩn từ giữ chỗ đến hoàn tất trên app?'); },
    get answer() { return translate('1) Nhắn tin/thương lượng giá qua Chat → 2) Người mua gửi yêu cầu giữ chỗ → 3) Người bán Chấp nhận giữ chỗ → 4) Hai bên đề xuất & chốt lịch hẹn gặp mặt → 5) Người bán bắt đầu giao, tải ảnh bàn giao và bấm Báo đã giao → 6) Người mua kiểm tra đồ trực tiếp và nhập mã 6 chữ số để hoàn tất.'); },
    keywords: ['quy trinh', 'giu cho', 'lich hen', 'ban giao', 'hoan tat'],
    get actionLabel() { return translate('Xem Giữ chỗ & lịch hẹn'); },
    actionTarget: 'Orders',
  },
  {
    id: 'ho-code-6-digits',
    category: 'handover',
    get question() { return translate('Mã xác nhận bàn giao 6 chữ số hoạt động như thế nào?'); },
    get answer() { return translate('Mã 6 chữ số dùng một lần để xác nhận đã nhận đồ, có hiệu lực 10 phút và tối đa 5 lần nhập sai. Khi cấp lại mã mới, mã cũ lập tức vô hiệu. Nếu mã hết hạn, giữ chỗ KHÔNG bị tự động hủy — người bán có thể cấp lại mã mới.'); },
    keywords: ['ma 6 chu so', 'ma xac nhan', '10 phut', 'nhap sai', 'cap lai'],
    get actionLabel() { return translate('Mở Giao dịch của tôi'); },
    actionTarget: 'Transactions',
  },
  {
    id: 'ho-24h-timeout',
    category: 'handover',
    get question() { return translate('Sau khi người bán báo đã giao mà quá 24 giờ chưa xác nhận thì sao?'); },
    get answer() { return translate('Hệ thống không tự động hoàn tất hay tự mở lại tin đăng. Sau 24 giờ chưa có mã xác nhận, giao dịch sẽ chuyển sang Kiểm duyệt viên xem xét dựa trên ảnh bằng chứng bàn giao và lịch sử trao đổi.'); },
    keywords: ['24 gio', '24h', 'qua han', 'khong xac nhan', 'bao da giao'],
    get actionLabel() { return translate('Mở Giao dịch của tôi'); },
    actionTarget: 'Transactions',
  },
  {
    id: 'ho-cancel-rules',
    category: 'handover',
    get question() { return translate('Khi nào được hủy giữ chỗ hoặc hủy sau khi đã báo giao?'); },
    get answer() { return translate('Trước khi người bán bấm Báo đã giao, một trong hai bên có thể chủ động hủy giữ chỗ và đồ vật sẽ quay về trạng thái Khả dụng. Sau khi đã báo giao, việc hủy cần có sự xác nhận đồng thuận của cả hai bên hoặc xử lý qua Kiểm duyệt viên.'); },
    keywords: ['huy giu cho', 'huy giao dich', 'sau bao giao'],
    get actionLabel() { return translate('Mở Giữ chỗ & lịch hẹn'); },
    actionTarget: 'Orders',
  },
  {
    id: 'ho-buyer-limits',
    category: 'handover',
    get question() { return translate('Người mua có bị giới hạn số lần giữ chỗ hay không?'); },
    get answer() { return translate('Không. Người mua không bị giới hạn số lượt giữ chỗ đang theo dõi. Trên mỗi tin đăng hoặc đồ vật chỉ tồn tại tối đa 1 giữ chỗ hiệu lực tại một thời điểm và giữ chỗ không tự động hủy sau 24 giờ.'); },
    keywords: ['gioi han giu cho', 'nguoi mua', 'dong thoi'],
  },

  // 5. Đánh giá & Uy tín (4)
  {
    id: 'rep-scoring',
    category: 'reputation',
    get question() { return translate('Điểm uy tín ban đầu là bao nhiêu và cộng/trừ theo sao thế nào?'); },
    get answer() { return translate('Tài khoản mới được duyệt bắt đầu với 100 điểm uy tín. Sau mỗi giao dịch hoàn tất, người mua được đánh giá người bán 1 lần trong vòng 15 ngày: 5★ (+2), 4★ (0), 3★ (-1), 2★ (-3), 1★ (-5). Nếu hết 15 ngày không gửi đánh giá, hệ thống tự cộng +1 điểm một lần (không cộng trùng với đánh giá).'); },
    keywords: ['diem uy tin', '100', 'danh gia', '5 sao', '1 sao', '15 ngay'],
  },
  {
    id: 'rep-low-star-review',
    category: 'reputation',
    get question() { return translate('Đánh giá 1–3 sao có bị trừ điểm uy tín ngay lập tức không?'); },
    get answer() { return translate('Không. Các đánh giá từ 1 đến 3 sao phải qua Kiểm duyệt viên xét duyệt trước khi áp dụng trừ điểm. Nếu thấy đánh giá chưa đúng sự thật, người bán có quyền gửi khiếu nại để được đối soát.'); },
    keywords: ['1-3 sao', 'tru diem', 'khieu nai danh gia', 'duyet danh gia'],
    get actionLabel() { return translate('Mở Giao dịch của tôi'); },
    actionTarget: 'Transactions',
  },
  {
    id: 'rep-lock-thresholds',
    category: 'reputation',
    get question() { return translate('Điểm uy tín giảm xuống bao nhiêu thì bị khóa tài khoản?'); },
    get answer() { return translate('• Từ 31 đến 50 điểm: khóa tạm thời 14 ngày. Hết hạn hệ thống tự mở lại và giữ nguyên số điểm (không khóa lại theo điểm cũ trừ khi có vi phạm mới).\n• Từ 30 điểm trở xuống (gồm đúng 30): khóa vĩnh viễn và bạn vẫn có quyền gửi khiếu nại kèm bằng chứng tới Kiểm duyệt viên.'); },
    keywords: ['khoa tam', 'khoa vinh vien', 'nguong diem', '50', '30', '14 ngay'],
  },
  {
    id: 'rep-benefits',
    category: 'reputation',
    get question() { return translate('Giữ điểm uy tín cao (từ 120 điểm) có lợi ích gì?'); },
    get answer() { return translate('Tài khoản đạt từ 120 điểm uy tín trở lên được nâng hạn mức tin đang mở/giữ chỗ từ 5 lên 10 tin cùng lúc và hiển thị hạng uy tín cao trên hồ sơ lẫn trang chi tiết sản phẩm.'); },
    keywords: ['120 diem', 'loi ich', 'uy tin cao', 'nang han muc'],
    get actionLabel() { return translate('Xem Hồ sơ của bạn'); },
    actionTarget: 'Profile',
  },

  // 6. An toàn & Tranh chấp (4)
  {
    id: 'saf-dispute-report',
    category: 'safety',
    get question() { return translate('Cách mở tranh chấp giao dịch và gửi báo cáo vi phạm đúng quy định?'); },
    get answer() { return translate('Với giao dịch phát sinh vấn đề, hãy mở Tranh chấp ngay trong Chi tiết giao dịch kèm ảnh chụp và mô tả cụ thể. Khi gửi Báo cáo vi phạm, cần đính kèm bằng chứng rõ ràng; hệ thống không tự trừ điểm ngay khi vừa nhận báo cáo và không nhân phạt nhiều lần cho cùng một hành vi.'); },
    keywords: ['tranh chap', 'bao cao vi pham', 'bang chung', 'khieu nai'],
    get actionLabel() { return translate('Mở Giao dịch của tôi'); },
    actionTarget: 'Transactions',
  },
  {
    id: 'saf-email-password',
    category: 'safety',
    get question() { return translate('Đổi email đăng nhập và đổi mật khẩu có làm mất dữ liệu không?'); },
    get answer() { return translate('Không. Đổi email yêu cầu xác thực mật khẩu hiện tại và nhập mã OTP 6 chữ số gửi tới email mới. Khi đổi mật khẩu thành công, chỉ phiên hiện tại được giữ (hoặc yêu cầu đăng nhập lại tùy thao tác) và các thiết bị khác sẽ tự động đăng xuất để bảo vệ tài khoản.'); },
    keywords: ['doi email', 'doi mat khau', 'dang xuat thiet bi khac'],
    get actionLabel() { return translate('Mở Cài đặt tài khoản'); },
    actionTarget: 'Settings',
  },
  {
    id: 'saf-delete-account',
    category: 'safety',
    get question() { return translate('Khi nào tôi có thể tự xóa tài khoản vĩnh viễn?'); },
    get answer() { return translate('Bạn có thể gửi yêu cầu xóa tài khoản trong Cài đặt khi không còn giao dịch nào đang xử lý. Sau khi xác nhận, toàn bộ tin đang mở sẽ ẩn ngay, mọi thiết bị bị đăng xuất và không thể đăng nhập lại (lịch sử giao dịch được lưu giữ để đối soát).'); },
    keywords: ['xoa tai khoan', 'vinh vien', 'vo hieu hoa'],
    get actionLabel() { return translate('Mở Cài đặt tài khoản'); },
    actionTarget: 'Settings',
  },
  {
    id: 'saf-meetup-tips',
    category: 'safety',
    get question() { return translate('Mẹo giao dịch an toàn tại KTX và Làng Đại học ĐHQG-HCM?'); },
    get answer() { return translate('• Hẹn gặp nơi đông người, đủ ánh sáng như sảnh KTX Khu A/Khu B, Nhà Văn hóa Sinh viên hoặc sân trường giờ hành chính.\n• Kiểm tra kỹ tình trạng món đồ rồi mới nhập mã xác nhận 6 chữ số.\n• Giữ toàn bộ trao đổi và mức giá chốt trên Chat của ứng dụng.\n• Không chuyển khoản đặt cọc qua kênh ngoài trước khi nhận hàng.'); },
    keywords: ['an toan', 'gap mat', 'ktx', 'lua dao', 'dat coc'],
  },
];

export const SUPPORT_SCENARIOS: SupportScenario[] = [
  {
    id: 'sup-otp',
    get title() { return translate('Không nhận được mã OTP qua email'); },
    icon: 'mail',
    steps: [
      'Kiểm tra đúng địa chỉ email sinh viên (.edu.vn) đã đăng ký và kiểm tra thư mục Spam / Quảng cáo.',
      'Chờ hết 60 giây đếm ngược và bấm Gửi lại mã (giới hạn 5 lần/giờ, 10 lần/ngày/email).',
      'Mỗi mã có hiệu lực 5 phút; hãy luôn nhập mã mới nhất vừa nhận.',
    ],
    get actionLabel() { return translate('Đi tới Xác minh email'); },
    actionTarget: 'VerifyEmail',
  },
  {
    id: 'sup-approval',
    get title() { return translate('Hồ sơ đang chờ duyệt hoặc bị từ chối'); },
    icon: 'user',
    steps: [
      'Mở Hồ sơ cá nhân để xem ghi chú lý do từ chối từ Kiểm duyệt viên (nếu có).',
      'Vào Cập nhật hồ sơ, kiểm tra lại họ tên, MSSV khớp với thẻ và tải ảnh thẻ sinh viên rõ nét.',
      'Trong thời gian chờ duyệt, bạn vẫn xem được các mặt hàng công khai trên sàn.',
    ],
    get actionLabel() { return translate('Mở Hồ sơ cá nhân'); },
    actionTarget: 'Profile',
  },
  {
    id: 'sup-dispute',
    get title() { return translate('Tranh chấp bàn giao hoặc khiếu nại điểm uy tín'); },
    icon: 'alert-triangle',
    steps: [
      'Vào Giao dịch của tôi, chọn giao dịch phát sinh vấn đề và bấm mở Tranh chấp kèm ảnh chụp thực tế.',
      'Nếu cần khiếu nại đánh giá 1–3 sao hoặc quyết định khóa tài khoản, gửi bằng chứng trực tiếp để Kiểm duyệt viên đối soát.',
      'Giữ nguyên lịch sử Chat và ảnh bàn giao trên app làm căn cứ xử lý.',
    ],
    get actionLabel() { return translate('Mở Giao dịch của tôi'); },
    actionTarget: 'Transactions',
  },
  {
    id: 'sup-orders',
    get title() { return translate('Cần đổi lịch hẹn hoặc hủy giữ chỗ'); },
    icon: 'calendar',
    steps: [
      'Mở Giữ chỗ & lịch hẹn để đề xuất lại giờ/địa điểm gặp mặt ngay trong đơn hàng.',
      'Trước khi người bán báo đã giao, một trong hai bên có thể hủy giữ chỗ trực tiếp.',
      'Sau khi đã báo giao, cần cả hai bên xác nhận đồng thuận hoặc nhờ Kiểm duyệt viên hỗ trợ.',
    ],
    get actionLabel() { return translate('Mở Giữ chỗ & lịch hẹn'); },
    actionTarget: 'Orders',
  },
  {
    id: 'sup-security',
    get title() { return translate('Sự cố đăng nhập, đổi email hoặc bảo mật tài khoản'); },
    icon: 'lock',
    steps: [
      'Vào Cài đặt tài khoản để đổi email đăng nhập (cần mật khẩu hiện tại + OTP email mới) hoặc đổi mật khẩu.',
      'Khi đổi mật khẩu thành công, các thiết bị khác tự động bị thu hồi phiên đăng nhập.',
      'Nếu quên mật khẩu, chọn Quên mật khẩu trên màn hình Đăng nhập để khôi phục bằng OTP.',
    ],
    get actionLabel() { return translate('Mở Cài đặt tài khoản'); },
    actionTarget: 'Settings',
  },
];

function stripVietnameseTones(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function searchHelpArticles(
  query: string,
  category: HelpCategoryId | 'all',
): HelpArticle[] {
  const byCategory =
    category === 'all'
      ? HELP_ARTICLES
      : HELP_ARTICLES.filter((article) => article.category === category);

  const normalizedQuery = stripVietnameseTones(query.trim());
  if (!normalizedQuery) {
    return byCategory;
  }

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  return byCategory.filter((article) => {
    const haystack = stripVietnameseTones(
      `${article.question} ${article.answer} ${article.keywords.join(' ')}`,
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

export function getHelpCategoryLabel(category: HelpCategoryId): string {
  return HELP_CATEGORIES.find((item) => item.id === category)?.label ?? translate('Hướng dẫn');
}
