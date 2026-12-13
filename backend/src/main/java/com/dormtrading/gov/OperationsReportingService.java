package com.dormtrading.gov;

import com.dormtrading.order.dispute.DisputeService;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class OperationsReportingService {
    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
    private final JdbcTemplate db;
    private final Clock clock;

    public OperationsReportingService(JdbcTemplate db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    public record Queue(String code, long pending, long overdue) {}
    public record Stage(String type, long count, long results, long returnedCards, long zeroResults) {}
    public record Dashboard(Instant asOf, LocalDate weekStart, boolean hasEvents, List<Queue> queues, List<Stage> funnel) {}
    public record DisputeTotals(long opened, long closed, long completed, long cancelled, double meanHours) {}
    public record DisputeCase(UUID orderId, String buyer, String seller, Instant openedAt, Instant closedAt, String outcome) {}
    public record MonthlyDisputes(String month, DisputeTotals totals, List<DisputeCase> cases, int page, boolean hasNext) {}

    public Dashboard dashboard(UUID moderatorId, String zone) {
        if (zone != null && !zone.matches("[A-Z0-9_]{1,50}")) {
            throw new GovernanceFailure(400, "INVALID_INPUT", "Mã khu vực không hợp lệ.");
        }
        Instant now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        LocalDate week = now.atZone(VN).toLocalDate().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        Timestamp from = Timestamp.from(week.atStartOfDay(VN).toInstant());
        var reports = ReportModerationService.pendingGroups(moderatorId);
        List<Object> queueArgs = new ArrayList<>();
        queueArgs.add(Timestamp.from(now));
        queueArgs.addAll(List.of(moderatorId, moderatorId)); // dispute parties
        queueArgs.addAll(List.of(moderatorId, moderatorId)); // review and complaint parties
        queueArgs.addAll(reports.args());
        List<Queue> queues = db.query("""
                SELECT 'profiles' AS code, count(*) AS pending, 0 AS overdue
                  FROM thanh_viens
                  WHERE email_verified AND ly_do_tu_choi IS NULL AND trang_thai_tai_khoan <> 'VO_HIEU_HOA'
                    AND (NOT profile_approved OR cho_duyet_lai)
                UNION ALL
                SELECT 'disputes', count(*), count(*) FILTER (WHERE %s <= ?)
                  FROM giao_dichs g WHERE g.trang_thai = 'CHO_XU_LY'
                    AND g.nguoi_ban_id <> ? AND g.nguoi_mua_id <> ?
                UNION ALL
                SELECT 'reviews', count(*), 0 FROM (
                    SELECT ma_danh_gia FROM danh_gias WHERE trang_thai = 'CHO_XET'
                    UNION ALL
                    SELECT ma_danh_gia FROM khieu_nais WHERE trang_thai = 'CHO_XU_LY'
                ) pending JOIN danh_gias d USING (ma_danh_gia)
                  WHERE d.nguoi_danh_gia_id <> ? AND d.nguoi_bi_danh_gia_id <> ?
                UNION ALL
                SELECT 'reports', (%s), 0
                """.formatted(DisputeService.RESPONSE_DEADLINE_SQL, reports.countSql()),
                (rs, n) -> new Queue(rs.getString(1), rs.getLong(2), rs.getLong(3)), queueArgs.toArray());
        List<Stage> funnel = db.query("""
                SELECT event_type, count(*), coalesce(sum(result_count), 0), coalesce(sum(displayed_count), 0),
                    count(*) FILTER (WHERE result_count = 0)
                FROM marketplace_events
                WHERE happened_at >= ? AND happened_at <= ? AND (CAST(? AS text) IS NULL OR location_code = ?)
                GROUP BY event_type ORDER BY event_type
                """, (rs, n) -> new Stage(rs.getString(1), rs.getLong(2), rs.getLong(3), rs.getLong(4), rs.getLong(5)),
                from, Timestamp.from(now), zone, zone);
        return new Dashboard(now, week, !funnel.isEmpty(), queues, funnel);
    }

    private static final String CASES = """
            WITH dispute_cases AS (
                SELECT g.ma_giao_dich, g.nguoi_mua_id, g.nguoi_ban_id, g.thoi_diem_chuyen_xu_ly AS opened_at,
                    COALESCE(d.thoi_diem, CASE g.trang_thai WHEN 'HOAN_TAT' THEN g.thoi_diem_hoan_tat
                        WHEN 'HUY' THEN g.thoi_diem_huy END) AS closed_at,
                    COALESCE(d.ket_luan, g.trang_thai) AS outcome
                FROM giao_dichs g
                LEFT JOIN quyet_dinh_giao_dichs d ON d.ma_giao_dich = g.ma_giao_dich
                WHERE g.thoi_diem_chuyen_xu_ly IS NOT NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM thanh_viens u
                      WHERE u.user_id IN (g.nguoi_mua_id, g.nguoi_ban_id) AND u.marketplace_demo
                  )
            ), changes AS (
                SELECT *, (opened_at >= ? AND opened_at < ?) AS opened_this_month,
                    COALESCE(closed_at >= ? AND closed_at < ?, FALSE) AS closed_this_month
                FROM dispute_cases
            )
            """;

    public MonthlyDisputes monthlyDisputes(String rawMonth, int page, int size) {
        if (page < 0 || page > 500 || size < 1 || size > 100) {
            throw new GovernanceFailure(400, "INVALID_INPUT", "Tham số phân trang không hợp lệ.");
        }
        final YearMonth month;
        try {
            month = rawMonth == null ? YearMonth.now(clock.withZone(VN)) : YearMonth.parse(rawMonth);
            if (month.getYear() < 2000 || month.getYear() > 2100) throw new DateTimeParseException("Year", "", 0);
        } catch (DateTimeParseException ex) {
            throw new GovernanceFailure(400, "INVALID_INPUT", "Tháng báo cáo phải theo dạng YYYY-MM.");
        }
        Timestamp from = Timestamp.from(month.atDay(1).atStartOfDay(VN).toInstant());
        Timestamp to = Timestamp.from(month.plusMonths(1).atDay(1).atStartOfDay(VN).toInstant());
        DisputeTotals totals = db.queryForObject(CASES + """
                SELECT count(*) FILTER (WHERE opened_this_month), count(*) FILTER (WHERE closed_this_month),
                    count(*) FILTER (WHERE closed_this_month AND outcome = 'HOAN_TAT'),
                    count(*) FILTER (WHERE closed_this_month AND outcome = 'HUY'),
                    COALESCE(round(avg(EXTRACT(EPOCH FROM (closed_at - opened_at)) / 3600)
                        FILTER (WHERE closed_this_month AND closed_at >= opened_at), 2), 0)
                FROM changes
                """, (rs, n) -> new DisputeTotals(rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getLong(4), rs.getDouble(5)),
                from, to, from, to);
        List<DisputeCase> rows = db.query(CASES + """
                SELECT c.ma_giao_dich, b.ho_ten, s.ho_ten, c.opened_at, c.closed_at, c.outcome
                FROM changes c
                JOIN thanh_viens b ON b.user_id = c.nguoi_mua_id
                JOIN thanh_viens s ON s.user_id = c.nguoi_ban_id
                WHERE c.opened_this_month OR c.closed_this_month
                ORDER BY CASE WHEN c.closed_this_month THEN c.closed_at ELSE c.opened_at END DESC, c.ma_giao_dich
                LIMIT ? OFFSET ?
                """, (rs, n) -> new DisputeCase(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                    rs.getTimestamp(4).toInstant(), rs.getTimestamp(5) == null ? null : rs.getTimestamp(5).toInstant(),
                    rs.getString(6)), from, to, from, to, size + 1, page * size);
        return new MonthlyDisputes(month.toString(), totals, List.copyOf(rows.subList(0, Math.min(size, rows.size()))),
                page, page < 500 && rows.size() > size);
    }
}
