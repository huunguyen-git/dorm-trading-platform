package com.dormtrading.catalog.discovery;

import com.dormtrading.catalog.ListingDtos;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class DiscoveryMetrics {
    private static final Logger log = LoggerFactory.getLogger(DiscoveryMetrics.class);
    private static final Pattern REQUEST_ID = Pattern.compile("[a-zA-Z0-9_-]{1,80}");
    private static final Pattern COURSE_CODE = Pattern.compile("[A-Z0-9][A-Z0-9_.-]{0,49}");
    private final JdbcTemplate db;
    private final Clock clock;

    public DiscoveryMetrics(JdbcTemplate db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    public void search(String requestId, UUID viewer, DiscoveryService.SearchCriteria criteria, ListingDtos.ListingPageDto result) {
        if (requestId == null || !REQUEST_ID.matcher(requestId).matches() || result.totalElements() == null
                || result.page() != 0 || (criteria.offset() != null && criteria.offset() != 0)) return;
        boolean filtered = criteria.q() != null || criteria.courseCode() != null || criteria.categoryId() != null
                || criteria.minPrice() != null || criteria.maxPrice() != null || Boolean.TRUE.equals(criteria.freeOnly())
                || criteria.type() != null || criteria.locationCode() != null || criteria.location() != null || criteria.radiusKm() != null;
        String course = normalizedCourse(criteria.courseCode() != null ? criteria.courseCode() : criteria.q());
        try {
            db.update("""
                    INSERT INTO marketplace_events(event_type, event_key, happened_at, location_code,
                        course_code, result_count, displayed_count)
                    SELECT ?, ?, ?, (SELECT ma_khu_vuc FROM khu_vucs WHERE ma_khu_vuc = ? AND hien_thi),
                        (SELECT upper(trim(ma_mon_hoc)) FROM tin_dangs
                            WHERE ma_mon_hoc IS NOT NULL AND upper(trim(ma_mon_hoc)) = ? LIMIT 1), ?, ?
                    WHERE NOT EXISTS (SELECT 1 FROM thanh_viens WHERE user_id = ? AND marketplace_demo)
                    ON CONFLICT DO NOTHING
                    """, filtered ? "SEARCH" : "DISCOVERY", requestId, Timestamp.from(clock.instant()),
                    criteria.locationCode(), course, result.totalElements(), result.items().size(), viewer);
        } catch (DataAccessException ex) {
            log.warn("Could not record discovery metrics ({})", ex.getClass().getSimpleName());
        }
    }

    public void listingView(String requestId, UUID viewer, ListingDtos.ListingDetailDto listing) {
        if (requestId == null || !REQUEST_ID.matcher(requestId).matches() || !"CONG_KHAI".equals(listing.status())) return;
        try {
            db.update("""
                    INSERT INTO marketplace_events(event_type, event_key, happened_at, location_code, course_code)
                    SELECT 'LISTING_VIEW', ?, ?, t.ma_khu_vuc, left(upper(nullif(trim(t.ma_mon_hoc), '')), 50)
                    FROM tin_dangs t JOIN thanh_viens seller ON seller.user_id = t.nguoi_dang_id
                    WHERE t.ma_tin = ? AND seller.user_id IS DISTINCT FROM CAST(? AS uuid)
                        AND NOT seller.marketplace_demo
                        AND NOT EXISTS (SELECT 1 FROM thanh_viens WHERE user_id = ? AND marketplace_demo)
                    ON CONFLICT DO NOTHING
                    """, requestId, Timestamp.from(clock.instant()), listing.id(), viewer, viewer);
        } catch (DataAccessException ex) {
            log.warn("Could not record listing view metrics ({})", ex.getClass().getSimpleName());
        }
    }

    private String normalizedCourse(String value) {
        if (value == null) return null;
        String normalized = value.strip().toUpperCase(Locale.ROOT);
        return COURSE_CODE.matcher(normalized).matches() ? normalized : null;
    }
}
