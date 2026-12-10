package com.dormtrading.catalog.discovery;

import com.dormtrading.catalog.ListingValidation;
import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Ghi nhận lượt tìm kiếm có lọc theo mã môn (FR-15, UC-38).
 *
 * <p>Chỉ lưu mã môn, không lưu từ khóa tự do: từ khóa có thể chứa thông tin cá nhân và làm bảng log
 * phình nhanh, trong khi xếp hạng "môn được tìm kiếm nhiều nhất" chỉ cần mã môn.
 *
 * <p>Gọi từ endpoint đọc {@code GET /api/v1/listings} nên dùng transaction riêng
 * ({@link Propagation#REQUIRES_NEW}) để không phá tính read-only của luồng tìm kiếm, và mọi lỗi ghi log
 * đều bị nuốt — log thống kê không được phép làm hỏng kết quả tìm kiếm của người dùng.
 */
@Service
public class SearchLogService {
    private static final Logger log = LoggerFactory.getLogger(SearchLogService.class);

    private final JdbcTemplate db;

    public SearchLogService(JdbcTemplate db) {
        this.db = db;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordCourseCodeSearch(String courseCode) {
        if (courseCode == null || courseCode.isBlank()) {
            return;
        }
        String code = courseCode.strip();
        if (code.length() > ListingValidation.MAX_COURSE_CODE_LENGTH) {
            return;
        }
        try {
            // Chuẩn hóa chữ thường để gom nhóm thống nhất; Locale.ROOT tránh 'I' thành 'ı' ở locale Thổ Nhĩ Kỳ.
            db.update("INSERT INTO lich_su_tim_kiem(ma_mon_hoc) VALUES (?)", code.toLowerCase(Locale.ROOT));
        } catch (RuntimeException ex) {
            log.warn("Không ghi được lượt tìm kiếm cho mã môn {}", code, ex);
        }
    }
}
