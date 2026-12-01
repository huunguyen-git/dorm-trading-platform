package com.dormtrading.iam.deletion;

import com.dormtrading.iam.auth.AccountRestrictedFailure;
import com.dormtrading.iam.auth.AuthFailure;
import com.dormtrading.iam.management.UserManagementDtos.UserDetail;
import com.dormtrading.iam.management.UserManagementService;
import com.dormtrading.review.reputation.ReputationLedgerService;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * P3-01 · UC-15 (người dùng tự xóa) và UC-16 (Kiểm duyệt viên xóa người dùng).
 *
 * <p>Xóa = chuyển {@code thanh_viens.trang_thai_tai_khoan → VO_HIEU_HOA} (vô hiệu hóa vĩnh viễn,
 * đã chặn đăng nhập/phiên/tìm kiếm từ P1-05). Không xóa dòng: lịch sử giao dịch và định danh
 * email vẫn được lưu giữ theo hậu điều kiện UC-15/UC-16.
 *
 * <p>Thứ tự khóa theo quy ước repo: {@code thanh_viens → tin_dangs (ORDER BY ma_tin)}.
 */
@Service
@Transactional(noRollbackFor = AuthFailure.class)
public class AccountDeletionService {

    /** UC-15 §3.3 / UC-16 §3.3: giao dịch "đang trong quá trình xử lý". */
    private static final Set<String> ACTIVE_TRANSACTION_STATUSES =
            Set.of("YEU_CAU", "GIU_CHO", "DANG_GIAO", "CHO_XAC_NHAN", "CHO_XU_LY");

    /** Tin còn hiển thị hoặc đang chờ → phải ẩn khi tài khoản bị xóa (UC-15 §2, UC-16 §2). */
    private static final Set<String> HIDEABLE_LISTING_STATUSES =
            Set.of("NHAP", "CHO_DUYET", "CONG_KHAI", "GIU_CHO");

    private static final String SELF_DELETE_REASON = "Người dùng tự xóa tài khoản";

    public record DeleteRequest(String reason, Long expectedVersion) {
    }

    private final JdbcTemplate db;
    private final Clock clock;
    private final UserManagementService userManagement;
    private final ReputationLedgerService reputationLedger;
    private final ObjectMapper objectMapper;

    public AccountDeletionService(
            JdbcTemplate db,
            Clock clock,
            UserManagementService userManagement,
            ReputationLedgerService reputationLedger,
            ObjectMapper objectMapper
    ) {
        this.db = db;
        this.clock = clock;
        this.userManagement = userManagement;
        this.reputationLedger = reputationLedger;
        this.objectMapper = objectMapper;
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }

    private Timestamp at(Instant instant) {
        return instant == null ? null : Timestamp.from(instant);
    }

    private Map<String, Object> one(String sql, Object... args) {
        var rows = db.queryForList(sql, args);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    /** UC-15 bước 4–6: người dùng tự xóa chính mình, xác nhận đã thực hiện ở client. */
    public UserDetail selfDelete(UUID userId, Long expectedVersion) {
        if (expectedVersion != null && expectedVersion < 0) {
            throw new AuthFailure(400, "INVALID_INPUT", "Phiên bản đối chiếu (expectedVersion) không hợp lệ.");
        }
        return deleteInternal(userId, userId, SELF_DELETE_REASON, "DELETE_ACCOUNT_SELF", expectedVersion);
    }

    /** UC-16 bước 2–6: Kiểm duyệt viên xóa người dùng, lý do bắt buộc, giữ phiên người thực hiện. */
    public UserDetail moderatorDelete(UUID actorId, UUID targetUserId, DeleteRequest request) {
        if (actorId == null || targetUserId == null || request == null) {
            throw new AuthFailure(400, "INVALID_INPUT", "Thông tin xóa tài khoản không hợp lệ.");
        }
        String reason = request.reason() == null ? "" : request.reason().strip();
        if (reason.isEmpty() || reason.length() > 1000) {
            throw new AuthFailure(400, "INVALID_INPUT", "Vui lòng nhập lý do xóa hợp lệ (tối đa 1000 ký tự).");
        }
        if (request.expectedVersion() != null && request.expectedVersion() < 0) {
            throw new AuthFailure(400, "INVALID_INPUT", "Phiên bản đối chiếu (expectedVersion) không hợp lệ.");
        }
        // UC-16 phạm vi: kiểm duyệt viên xóa "một người dùng được chọn", không phải chính mình.
        if (actorId.equals(targetUserId)) {
            throw new AuthFailure(400, "CANNOT_DELETE_SELF", "Không thể xóa tài khoản của chính mình tại đây.");
        }
        return deleteInternal(actorId, targetUserId, reason, "DELETE_ACCOUNT_MODERATOR",
                request.expectedVersion());
    }

    private UserDetail deleteInternal(
            UUID actorId,
            UUID targetUserId,
            String reason,
            String auditAction,
            Long expectedVersion
    ) {
        Map<String, Object> lockedRow = one("SELECT * FROM thanh_viens WHERE user_id = ? FOR UPDATE", targetUserId);
        if (lockedRow == null) {
            throw new AuthFailure(404, "USER_NOT_FOUND", "Không tìm thấy người dùng.");
        }

        Instant currentTime = now();

        if (!"DELETE_ACCOUNT_SELF".equals(auditAction)) {
            enforceDeletionPrivilege(actorId, targetUserId, currentTime);
        } else {
            // P1-05/UC-13 cùng chuẩn với ProfileService.requireMutable và AuthService.changePassword:
            // tài khoản đang bị khóa không được tự xóa để xóa sạch trạng thái hạn chế/khiếu nại.
            // Khóa tạm đã hết hạn nhưng chưa đối soát thì mở khóa trước rồi xét tiếp (FR-12).
            if (isRestricted(lockedRow) && reconcileExpiredTemporaryLock(targetUserId)) {
                lockedRow = one("SELECT * FROM thanh_viens WHERE user_id = ? FOR UPDATE", targetUserId);
                if (lockedRow == null) {
                    throw new AuthFailure(404, "USER_NOT_FOUND", "Không tìm thấy người dùng.");
                }
            }
            if (isRestricted(lockedRow)) {
                throw restrictionFailure(lockedRow);
            }
        }

        if ("VO_HIEU_HOA".equals(lockedRow.get("trang_thai_tai_khoan"))) {
            throw new AuthFailure(409, "ACCOUNT_DELETED", "Tài khoản người dùng đã bị vô hiệu hóa hoặc xóa.");
        }

        long currentVersion = ((Number) lockedRow.get("version")).longValue();
        if (expectedVersion != null && expectedVersion != currentVersion) {
            throw new AuthFailure(
                    409,
                    "STATE_CONFLICT",
                    "Trạng thái tài khoản vừa bị thay đổi đồng thời. Vui lòng tải lại dữ liệu mới nhất."
            );
        }

        // Bước 5 "kiểm tra lại điều kiện giao dịch": đếm sau khi đã giữ khóa thanh_viens.
        Integer activeTransactions = db.queryForObject(
                "SELECT COUNT(*) FROM giao_dichs " +
                "WHERE (nguoi_mua_id = ? OR nguoi_ban_id = ?) AND trang_thai = ANY(?)",
                Integer.class,
                targetUserId,
                targetUserId,
                ACTIVE_TRANSACTION_STATUSES.toArray(String[]::new)
        );
        if (activeTransactions != null && activeTransactions > 0) {
            throw new AuthFailure(
                    409,
                    "ACTIVE_TRANSACTIONS",
                    "Tài khoản đang có " + activeTransactions + " giao dịch chưa hoàn tất. " +
                    "Hãy hoàn tất hoặc hủy các giao dịch đang xử lý trước khi xóa."
            );
        }

        String previousStatus = (String) lockedRow.get("trang_thai_tai_khoan");

        // Ẩn tin đăng theo đúng thứ tự khóa: chọn khóa ORDER BY ma_tin rồi cập nhật theo khóa.
        db.queryForList(
                "SELECT ma_tin FROM tin_dangs WHERE nguoi_dang_id = ? AND trang_thai = ANY(?) " +
                "ORDER BY ma_tin FOR UPDATE",
                targetUserId,
                HIDEABLE_LISTING_STATUSES.toArray(String[]::new)
        );
        int hiddenListings = db.update(
                "UPDATE tin_dangs SET trang_thai = 'AN', ly_do_an = ?, closed_at = ?, " +
                "       updated_at = ?, version = version + 1 " +
                "WHERE nguoi_dang_id = ? AND trang_thai = ANY(?)",
                "Tài khoản đã bị xóa",
                at(currentTime),
                at(currentTime),
                targetUserId,
                HIDEABLE_LISTING_STATUSES.toArray(String[]::new)
        );

        db.update(
                "UPDATE thanh_viens " +
                "SET trang_thai_tai_khoan = 'VO_HIEU_HOA', " +
                "    loai_han_che = NULL, " +
                "    khoa_den_ngay = NULL, " +
                "    ly_do_han_che = ?, " +
                "    cho_phep_khieu_nai = FALSE, " +
                "    updated_at = ?, " +
                "    version = version + 1 " +
                "WHERE user_id = ?",
                reason,
                at(currentTime),
                targetUserId
        );

        // UC-15 §3.1 bước 6 / UC-16 §3.1 bước 5: kết thúc MỌI phiên của tài khoản bị xóa
        // (khác khóa tạm thời chỉ revoke admin-web). Phiên người thực hiện UC-16 không đổi.
        int revokedSessions = db.update(
                "UPDATE auth_session SET revoked = TRUE WHERE user_id = ? AND revoked = FALSE",
                targetUserId
        );

        // Tài khoản nhân sự bị xóa không còn hiệu lực vai trò: nếu giữ trang_thai_hieu_luc = TRUE thì
        // các truy vấn lọc theo vai trò (UserManagementService) vẫn coi tài khoản đã xóa là staff.
        // GREATEST giữ bất biến ket_thuc >= bat_dau với vai trò được hẹn hiệu lực trong tương lai.
        int endedAdminRoles = db.update(
                "UPDATE vai_tro_quan_tri SET trang_thai_hieu_luc = FALSE, ket_thuc = GREATEST(?, bat_dau) " +
                "WHERE user_id = ? AND trang_thai_hieu_luc = TRUE",
                at(currentTime),
                targetUserId
        );

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("hiddenListings", hiddenListings);
        details.put("revokedSessions", revokedSessions);
        if (endedAdminRoles > 0) {
            details.put("endedAdminRoles", endedAdminRoles);
        }
        if ("DELETE_ACCOUNT_MODERATOR".equals(auditAction)) {
            details.put("initiatedBy", "MODERATOR");
        }

        db.update(
                "INSERT INTO nhat_ky_kiem_duyet(" +
                "id, target_user_id, actor_user_id, action_type, reason, previous_status, new_status, " +
                "lock_type, locked_until, appealable, details, created_at) " +
                "VALUES (?, ?, ?, ?, ?, ?, 'VO_HIEU_HOA', NULL, NULL, FALSE, CAST(? AS jsonb), ?)",
                UUID.randomUUID(),
                targetUserId,
                actorId,
                auditAction,
                reason,
                previousStatus,
                toJson(details),
                at(currentTime)
        );

        return userManagement.getUserDetail(targetUserId);
    }

    private boolean isRestricted(Map<String, Object> row) {
        return row != null && "BI_KHOA".equals(row.get("trang_thai_tai_khoan"));
    }

    /** FR-12: khóa tạm hết hạn được đối soát (mở khóa) trước khi chặn thao tác. */
    private boolean reconcileExpiredTemporaryLock(UUID userId) {
        return reputationLedger.reconcileExpiredTemporaryLock(userId);
    }

    private AccountRestrictedFailure restrictionFailure(Map<String, Object> row) {
        var lockedUntil = row.get("khoa_den_ngay");
        return new AccountRestrictedFailure(new AccountRestrictedFailure.RestrictionPayload(
                row.get("trang_thai_tai_khoan").toString(),
                (String) row.get("loai_han_che"),
                (String) row.get("ly_do_han_che"),
                lockedUntil instanceof Timestamp timestamp ? timestamp.toInstant() : null,
                Boolean.TRUE.equals(row.get("cho_phep_khieu_nai")),
                ((Number) row.get("diem_uy_tin")).intValue()
        ));
    }

    /** Cùng chuẩn quyền với khóa/mở khóa tài khoản (UC-13): Kiểm duyệt viên không chạm staff cấp cao hơn. */
    private void enforceDeletionPrivilege(UUID actorId, UUID targetUserId, Instant currentTime) {
        Set<String> actorRoles = loadActiveAdminRoles(actorId, currentTime);
        Set<String> targetRoles = loadActiveAdminRoles(targetUserId, currentTime);

        boolean actorIsSenior = actorRoles.contains("QUAN_TRI_VIEN_CAP_CAO");
        boolean targetIsStaff = targetRoles.contains("KIEM_DUYET_VIEN")
                || targetRoles.contains("QUAN_TRI_VIEN_CAP_CAO");

        if (!actorIsSenior && targetIsStaff) {
            throw new AuthFailure(
                    403,
                    "INSUFFICIENT_PRIVILEGE",
                    "Kiểm duyệt viên không được xóa Kiểm duyệt viên khác hoặc Quản trị viên cấp cao."
            );
        }
    }

    private Set<String> loadActiveAdminRoles(UUID userId, Instant currentTime) {
        var rows = db.queryForList(
                "SELECT loai_vai_tro FROM vai_tro_quan_tri " +
                "WHERE user_id = ? AND trang_thai_hieu_luc = TRUE " +
                "  AND bat_dau <= ? AND (ket_thuc IS NULL OR ket_thuc > ?)",
                String.class,
                userId,
                at(currentTime),
                at(currentTime)
        );
        return new HashSet<>(rows);
    }

    private String toJson(Map<String, Object> map) {
        try {
            return objectMapper.writeValueAsString(map);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialize audit details", e);
        }
    }
}
