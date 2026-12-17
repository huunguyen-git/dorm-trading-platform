package com.dormtrading.catalog.discovery;

import com.dormtrading.catalog.ListingDtos;
import com.dormtrading.catalog.ListingLifecycleHelper;
import com.dormtrading.catalog.ListingValidation;
import com.dormtrading.common.CursorToken;
import com.dormtrading.iam.auth.AuthFailure;
import com.dormtrading.iam.profile.AvatarUrlHelper;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class DiscoveryService {

    public static final int DEFAULT_PAGE_SIZE = 20;
    public static final int MAX_DISCOVERY_PAGE_SIZE = 50;
    public static final int MAX_LEGACY_OFFSET = 10000;

    private final JdbcTemplate db;
    private final ListingLifecycleHelper lifecycleHelper;

    public DiscoveryService(JdbcTemplate db, ListingLifecycleHelper lifecycleHelper) {
        this.db = db;
        this.lifecycleHelper = lifecycleHelper;
    }

    public record SearchCriteria(
            String q,
            String categoryId,
            String courseCode,
            Integer minPrice,
            Integer maxPrice,
            Boolean freeOnly,
            String type,
            String locationCode,
            String location,
            Double lat,
            Double lng,
            Double radiusKm,
            String sort,
            Integer page,
            Integer size,
            Integer offset
    ) {
    }

    @Transactional(readOnly = true)
    public ListingDtos.CategoriesResponse getCategories() {
        List<ListingDtos.ListingCategoryDto> items = db.query(
                """
                SELECT ma_danh_muc, ten, danh_muc_cha_id, mo_ta
                FROM danh_mucs
                WHERE hien_thi = TRUE
                ORDER BY danh_muc_cha_id NULLS FIRST, ma_danh_muc ASC
                """,
                (rs, rowNum) -> new ListingDtos.ListingCategoryDto(
                        rs.getString("ma_danh_muc"),
                        rs.getString("ten"),
                        rs.getString("danh_muc_cha_id"),
                        rs.getString("mo_ta")
                )
        );

        Map<String, ListingDtos.ListingCategoryDto> byId = new LinkedHashMap<>();
        for (ListingDtos.ListingCategoryDto item : items) {
            byId.put(item.id(), item);
        }

        Map<String, List<ListingDtos.ListingCategoryDto>> childrenByParent = new LinkedHashMap<>();
        List<ListingDtos.ListingCategoryDto> roots = new ArrayList<>();
        for (ListingDtos.ListingCategoryDto item : items) {
            if (item.parentId() != null && byId.containsKey(item.parentId())) {
                childrenByParent.computeIfAbsent(item.parentId(), k -> new ArrayList<>()).add(item);
            } else {
                roots.add(item);
            }
        }

        List<ListingDtos.CategoryTreeNodeDto> tree = new ArrayList<>(roots.size());
        for (ListingDtos.ListingCategoryDto root : roots) {
            tree.add(buildTreeNode(root, childrenByParent, new HashSet<>()));
        }

        return new ListingDtos.CategoriesResponse(List.copyOf(items), List.copyOf(tree));
    }

    @Transactional(readOnly = true)
    public ListingDtos.LocationsResponse getLocations() {
        List<ListingDtos.LocationZoneDto> items = db.query(
                """
                SELECT ma_khu_vuc, ten, nhom, vi_do, kinh_do
                FROM khu_vucs
                WHERE hien_thi = TRUE
                ORDER BY thu_tu ASC, ma_khu_vuc ASC
                """,
                (rs, rowNum) -> new ListingDtos.LocationZoneDto(
                        rs.getString("ma_khu_vuc"),
                        rs.getString("ten"),
                        rs.getString("nhom"),
                        rs.getDouble("vi_do"),
                        rs.getDouble("kinh_do")
                )
        );
        return new ListingDtos.LocationsResponse(List.copyOf(items));
    }

    @Transactional(readOnly = true)
    public ListingDtos.ListingPageDto searchListings(SearchCriteria criteria) {
        return searchListings(criteria, null);
    }

    private record ListingCursor(int rank, double metric, Instant publishedAt, UUID id) {
        private String encode(String scope) {
            return CursorToken.encode(scope, Integer.toString(rank), Double.toString(metric), publishedAt.toString(), id.toString());
        }

        private static ListingCursor decode(String token, String scope) {
            try {
                String[] fields = CursorToken.decode(token, 5);
                if (!scope.equals(fields[0])) throw CursorToken.invalid();
                int rank = Integer.parseInt(fields[1]);
                double metric = Double.parseDouble(fields[2]);
                if (rank < 0 || rank > 2 || Double.isNaN(metric)) throw CursorToken.invalid();
                Instant publishedAt = Instant.parse(fields[3]);
                if (publishedAt.getEpochSecond() < 0 || publishedAt.getEpochSecond() > 253402300799L) {
                    throw CursorToken.invalid();
                }
                return new ListingCursor(rank, metric, publishedAt, UUID.fromString(fields[4]));
            } catch (IllegalArgumentException | java.time.DateTimeException ex) {
                throw CursorToken.invalid();
            }
        }
    }

    private record ListingRow(ListingDtos.ListingSummaryDto item, ListingCursor cursor) {}

    @Transactional(readOnly = true)
    public ListingDtos.ListingPageDto searchListings(SearchCriteria criteria, String cursor) {
        SearchCriteria input = criteria != null
                ? criteria
                : new SearchCriteria(null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);

        ListingValidation.validatePriceRange(input.minPrice(), input.maxPrice());

        int resolvedSize = input.size() != null ? input.size() : DEFAULT_PAGE_SIZE;
        if (resolvedSize < 1 || resolvedSize > MAX_DISCOVERY_PAGE_SIZE) {
            throw new AuthFailure(400, "INVALID_INPUT", "Kích thước trang phải từ 1 đến " + MAX_DISCOVERY_PAGE_SIZE + ".");
        }

        boolean cursorMode = cursor != null;
        if (cursorMode && (input.page() != null || input.offset() != null)) throw CursorToken.invalid();
        String cursorScope = cursorMode ? CursorToken.scope(input.q(), input.categoryId(), input.courseCode(),
                input.minPrice(), input.maxPrice(), input.freeOnly(), input.type(), input.locationCode(),
                input.location(), input.lat(), input.lng(), input.radiusKm(), input.sort(), resolvedSize) : null;
        ListingCursor anchor = cursorMode && !"start".equals(cursor) ? ListingCursor.decode(cursor, cursorScope) : null;
        if (input.offset() != null && (input.offset() < 0 || input.offset() > MAX_LEGACY_OFFSET)) {
            throw new AuthFailure(400, "INVALID_INPUT", "Vị trí trang không hợp lệ.");
        }

        int resolvedPage;
        long resolvedOffset;
        if (input.page() != null) {
            resolvedPage = ListingValidation.validatePage(input.page());
            resolvedOffset = (long) resolvedPage * resolvedSize;
            if (resolvedOffset > MAX_LEGACY_OFFSET) {
                throw new AuthFailure(400, "INVALID_INPUT", "Vị trí trang vượt quá giới hạn cho phép.");
            }
        } else if (input.offset() != null) {
            resolvedOffset = input.offset();
            resolvedPage = input.offset() / resolvedSize;
        } else {
            resolvedPage = 0;
            resolvedOffset = 0L;
        }

        String resolvedType = normalizeType(input.type());
        String resolvedSort = normalizeSort(input.sort());

        String trimmedQ = ListingValidation.optionalText(
                input.q(),
                ListingValidation.MAX_SEARCH_QUERY_LENGTH,
                "Từ khóa tìm kiếm không được vượt quá " + ListingValidation.MAX_SEARCH_QUERY_LENGTH + " ký tự."
        );
        boolean prioritizeExactKeyword = trimmedQ != null && "newest".equals(resolvedSort);
        String trimmedCategoryId = ListingValidation.optionalText(
                input.categoryId(),
                ListingValidation.MAX_CATEGORY_ID_LENGTH,
                "Mã danh mục không hợp lệ."
        );
        String trimmedCourseCode = ListingValidation.optionalText(
                input.courseCode(),
                ListingValidation.MAX_COURSE_CODE_LENGTH,
                "Mã môn học không được vượt quá " + ListingValidation.MAX_COURSE_CODE_LENGTH + " ký tự."
        );
        String trimmedLocationCode = ListingValidation.optionalText(
                input.locationCode(),
                ListingValidation.MAX_LOCATION_CODE_LENGTH,
                "Mã khu vực không hợp lệ."
        );
        String trimmedLocation = ListingValidation.optionalText(
                input.location(),
                ListingValidation.MAX_LOCATION_TEXT_LENGTH,
                "Từ khóa khu vực không được vượt quá " + ListingValidation.MAX_LOCATION_TEXT_LENGTH + " ký tự."
        );

        if (input.lat() != null || input.lng() != null) {
            ListingValidation.validateCoordinates(input.lat(), input.lng());
        }
        if (input.radiusKm() != null) {
            if (Double.isNaN(input.radiusKm()) || Double.isInfinite(input.radiusKm()) || input.radiusKm() <= 0.0) {
                throw new AuthFailure(400, "INVALID_LOCATION", "Bán kính tìm kiếm phải lớn hơn 0 km.");
            }
        }

        Double originLat = null;
        Double originLng = null;
        boolean applyExactLocationCodeFilter;
        boolean needsOriginCoords = input.radiusKm() != null || "distance_asc".equals(resolvedSort);

        if (input.lat() != null && input.lng() != null) {
            originLat = input.lat();
            originLng = input.lng();
            applyExactLocationCodeFilter = trimmedLocationCode != null && !needsOriginCoords;
        } else if (needsOriginCoords) {
            if (trimmedLocationCode == null) {
                throw new AuthFailure(
                        400,
                        "INVALID_LOCATION",
                        "Cần cung cấp đầy đủ tọa độ (lat, lng) hoặc mã khu vực (locationCode) hợp lệ."
                );
            }
            Coordinates zoneCoords = findLocationCoordinates(trimmedLocationCode);
            if (zoneCoords == null) {
                throw new AuthFailure(
                        400,
                        "INVALID_LOCATION",
                        "Mã khu vực không tồn tại hoặc không khả dụng để tính khoảng cách."
                );
            }
            originLat = zoneCoords.latitude();
            originLng = zoneCoords.longitude();
            applyExactLocationCodeFilter = false;
        } else {
            applyExactLocationCodeFilter = trimmedLocationCode != null;
        }

        // Strictly read-only public discovery: filter overdue CONG_KHAI rows inline without mutating DB on GET;
        // background ListingExpiryScheduler persists HET_HAN transitions in bounded batches.
        Instant now = lifecycleHelper.now();
        Timestamp nowTs = Timestamp.from(now);

        StringBuilder cteSql = new StringBuilder();
        List<Object> cteParams = new ArrayList<>();

        if (trimmedCategoryId != null) {
            cteSql.append("""
                    WITH RECURSIVE cat_tree AS (
                        SELECT ma_danh_muc
                        FROM danh_mucs
                        WHERE ma_danh_muc = ? AND hien_thi = TRUE
                        UNION
                        SELECT c.ma_danh_muc
                        FROM danh_mucs c
                        JOIN cat_tree ct ON c.danh_muc_cha_id = ct.ma_danh_muc
                        WHERE c.hien_thi = TRUE
                    ),
                    candidate_listings AS (
                    """);
            cteParams.add(trimmedCategoryId);
        } else {
            cteSql.append("WITH candidate_listings AS (\n");
        }

        cteSql.append("""
                    SELECT
                        t.ma_tin,
                        t.nguoi_dang_id,
                        t.tieu_de,
                        t.mo_ta,
                        t.tinh_trang,
                        t.gia_vnd,
                        t.hinh_thuc,
                        t.trang_thai,
                        t.ma_danh_muc,
                        dm.ten AS category_name,
                        t.ma_mon_hoc,
                        t.ten_mon_hoc,
                        t.tac_gia,
                        t.ma_khu_vuc,
                        k.ten AS location_name,
                        t.khu_vuc,
                        COALESCE(t.vi_do, k.vi_do) AS resolved_lat,
                        COALESCE(t.kinh_do, k.kinh_do) AS resolved_lng,
                """);

        if (originLat != null && originLng != null) {
            cteSql.append("""
                        CASE
                            WHEN COALESCE(t.vi_do, k.vi_do) IS NOT NULL
                             AND COALESCE(t.kinh_do, k.kinh_do) IS NOT NULL
                            THEN 2.0 * 6371.0 * asin(sqrt(LEAST(1.0, GREATEST(0.0,
                                power(sin(radians(COALESCE(t.vi_do, k.vi_do) - ?) / 2.0), 2)
                                + cos(radians(?)) * cos(radians(COALESCE(t.vi_do, k.vi_do)))
                                  * power(sin(radians(COALESCE(t.kinh_do, k.kinh_do) - ?) / 2.0), 2)
                            ))))
                            ELSE NULL
                        END AS distance_km,
                    """);
            cteParams.add(originLat);
            cteParams.add(originLat);
            cteParams.add(originLng);
        } else {
            cteSql.append("        CAST(NULL AS DOUBLE PRECISION) AS distance_km,\n");
        }

        if (prioritizeExactKeyword) {
            cteSql.append("""
                        CASE WHEN lower(t.ma_mon_hoc) = lower(?) THEN 0
                             WHEN lower(t.tieu_de) = lower(?) THEN 1
                             ELSE 2 END AS keyword_rank,
                    """);
            cteParams.add(trimmedQ);
            cteParams.add(trimmedQ);
        } else {
            cteSql.append("        0 AS keyword_rank,\n");
        }

        cteSql.append("""
                        t.hinh_anh,
                        t.published_at,
                        t.expires_at,
                        t.so_lan_gia_han,
                        t.created_at,
                        t.updated_at,
                        t.version,
                        u.ho_ten AS seller_display_name,
                        u.diem_uy_tin AS seller_reputation_score,
                        u.avatar_updated_at AS seller_avatar_updated_at
                    FROM tin_dangs t
                    JOIN thanh_viens u ON u.user_id = t.nguoi_dang_id
                    LEFT JOIN danh_mucs dm ON dm.ma_danh_muc = t.ma_danh_muc
                    LEFT JOIN khu_vucs k ON k.ma_khu_vuc = t.ma_khu_vuc
                    WHERE t.trang_thai = 'CONG_KHAI'
                      AND u.trang_thai_tai_khoan NOT IN ('BI_KHOA', 'VO_HIEU_HOA')
                      AND (t.expires_at IS NULL OR t.expires_at > ?)
                      AND NOT EXISTS (
                          SELECT 1
                          FROM tin_dang_do_vat tdv_u
                          JOIN do_vats dv_u ON dv_u.ma_vat = tdv_u.ma_vat
                          WHERE tdv_u.ma_tin = t.ma_tin
                            AND dv_u.trang_thai <> 'KHA_DUNG'
                      )
                """);
        cteParams.add(nowTs);

        if (trimmedQ != null) {
            String pattern = toContainsPattern(trimmedQ);
            cteSql.append("""
                      AND (
                          unipass_search_text(COALESCE(t.tieu_de, '') || E'\\n' || COALESCE(t.mo_ta, '') || E'\\n' ||
                              COALESCE(t.ma_mon_hoc, '') || E'\\n' || COALESCE(t.ten_mon_hoc, '') || E'\\n' || COALESCE(t.tac_gia, ''))
                              ILIKE NULLIF(unipass_search_text(?), '%%') ESCAPE '\\'
                          OR t.ma_tin = ANY(ARRAY(
                              SELECT DISTINCT tdv_q.ma_tin
                              FROM tin_dang_do_vat tdv_q
                              JOIN do_vats dv_q ON dv_q.ma_vat = tdv_q.ma_vat
                              WHERE unipass_search_text(dv_q.ten) ILIKE NULLIF(unipass_search_text(?), '%%') ESCAPE '\\'
                          ))
                      )
                    """);
            cteParams.add(pattern);
            cteParams.add(pattern);
        }

        if (trimmedCategoryId != null) {
            cteSql.append("      AND t.ma_danh_muc IN (SELECT ma_danh_muc FROM cat_tree)\n");
        }

        if (trimmedCourseCode != null) {
            cteSql.append("      AND t.ma_mon_hoc ILIKE ? ESCAPE '\\'\n");
            cteParams.add(toContainsPattern(trimmedCourseCode));
        }

        if (input.minPrice() != null) {
            cteSql.append("      AND t.gia_vnd >= ?\n");
            cteParams.add(input.minPrice());
        }

        if (input.maxPrice() != null) {
            cteSql.append("      AND t.gia_vnd <= ?\n");
            cteParams.add(input.maxPrice());
        }

        if (Boolean.TRUE.equals(input.freeOnly())) {
            cteSql.append("      AND t.gia_vnd = 0\n");
        }

        if (resolvedType != null) {
            switch (resolvedType) {
                case "SINGLE" -> cteSql.append("      AND t.hinh_thuc <> 'BAN_COMBO'\n");
                case "COMBO" -> cteSql.append("      AND t.hinh_thuc = 'BAN_COMBO'\n");
                case "FREE" -> cteSql.append("      AND t.gia_vnd = 0\n");
                default -> throw new AuthFailure(400, "INVALID_INPUT", "Loại tin đăng không hợp lệ.");
            }
        }

        if (applyExactLocationCodeFilter) {
            cteSql.append("      AND t.ma_khu_vuc = ?\n");
            cteParams.add(trimmedLocationCode);
        }

        if (trimmedLocation != null) {
            String locPattern = toContainsPattern(trimmedLocation);
            cteSql.append("      AND (t.khu_vuc ILIKE ? ESCAPE '\\' OR k.ten ILIKE ? ESCAPE '\\')\n");
            cteParams.add(locPattern);
            cteParams.add(locPattern);
        }

        cteSql.append(")\n");

        String radiusFilterClause = input.radiusKm() != null
                ? "WHERE distance_km IS NOT NULL AND distance_km <= ?\n"
                : "";

        StringBuilder countSql = new StringBuilder(cteSql);
        countSql.append("SELECT COUNT(*) FROM candidate_listings\n");
        countSql.append(radiusFilterClause);

        List<Object> countParams = new ArrayList<>(cteParams);
        if (input.radiusKm() != null) {
            countParams.add(input.radiusKm());
        }

        Long totalElements = anchor == null ? db.queryForObject(countSql.toString(), Long.class, countParams.toArray()) : null;
        Integer totalPages = totalElements == null ? null
                : ListingValidation.calculateTotalPages(totalElements, resolvedSize);
        boolean offsetMode = input.page() == null && input.offset() != null;
        if (!cursorMode) {
            int lastPage = MAX_LEGACY_OFFSET / resolvedSize;
            if (!offsetMode) lastPage = Math.min(lastPage, ListingValidation.MAX_PAGE);
            totalPages = Math.min(totalPages, lastPage + 1);
        }
        if (Long.valueOf(0).equals(totalElements)) {
            return new ListingDtos.ListingPageDto(List.of(), resolvedPage, resolvedSize, 0L, 0, false, null);
        }

        String metric = switch (resolvedSort) {
            case "price_asc" -> "gia_vnd::double precision";
            case "price_desc" -> "-gia_vnd::double precision";
            case "distance_asc" -> "COALESCE(distance_km, 'Infinity'::double precision)";
            default -> "0::double precision";
        };

        StringBuilder dataSql = new StringBuilder(cteSql);
        dataSql.append(", ranked_listings AS (SELECT *, ").append(metric)
                .append(" AS sort_metric, COALESCE(published_at, created_at) AS sort_at FROM candidate_listings\n");
        if (!radiusFilterClause.isEmpty()) {
            dataSql.append("    ").append(radiusFilterClause);
        }
        dataSql.append("), paged_listings AS (\n    SELECT * FROM ranked_listings\n");
        if (anchor != null) {
            dataSql.append("""
                    WHERE (keyword_rank, sort_metric) > (?, ?)
                       OR ((keyword_rank, sort_metric) = (?, ?) AND (sort_at, ma_tin) < (?, ?))
                    """);
        }
        dataSql.append("    ORDER BY keyword_rank, ").append(buildOrderByClause(resolvedSort, "")).append("\n");
        dataSql.append("    LIMIT ? OFFSET ?\n");
        dataSql.append(")\n");
        dataSql.append("""
                SELECT
                    p.*,
                    COALESCE(ic.item_count, 0) AS item_count,
                    seller_stats.avg_rating AS seller_avg_rating,
                    COALESCE(seller_stats.review_count, 0) AS seller_review_count
                FROM paged_listings p
                LEFT JOIN LATERAL (
                    SELECT COUNT(*)::int AS item_count
                    FROM tin_dang_do_vat tdv
                    WHERE tdv.ma_tin = p.ma_tin
                ) ic ON TRUE
                LEFT JOIN LATERAL (
                    SELECT
                        AVG(dg.so_sao)::double precision AS avg_rating,
                        COUNT(*)::int AS review_count
                    FROM danh_gias dg
                    WHERE dg.nguoi_bi_danh_gia_id = p.nguoi_dang_id
                      AND dg.trang_thai = 'CHAP_NHAN'
                ) seller_stats ON TRUE
                ORDER BY p.keyword_rank,\s""").append(buildOrderByClause(resolvedSort, "p."));

        List<Object> dataParams = new ArrayList<>(cteParams);
        if (input.radiusKm() != null) {
            dataParams.add(input.radiusKm());
        }
        if (anchor != null) {
            dataParams.add(anchor.rank());
            dataParams.add(anchor.metric());
            dataParams.add(anchor.rank());
            dataParams.add(anchor.metric());
            dataParams.add(Timestamp.from(anchor.publishedAt()));
            dataParams.add(anchor.id());
        }
        dataParams.add(cursorMode ? resolvedSize + 1 : resolvedSize);
        dataParams.add(resolvedOffset);

        List<ListingRow> rows = db.query(
                dataSql.toString(),
                (rs, rowNum) -> new ListingRow(mapSummaryRow(rs, now, false),
                        new ListingCursor(rs.getInt("keyword_rank"), rs.getDouble("sort_metric"),
                                rs.getTimestamp("sort_at").toInstant(), rs.getObject("ma_tin", UUID.class))),
                dataParams.toArray()
        );

        long nextOffset = resolvedOffset + resolvedSize;
        boolean hasNext = cursorMode ? rows.size() > resolvedSize
                : nextOffset <= MAX_LEGACY_OFFSET && nextOffset < totalElements
                    && (offsetMode || resolvedPage < ListingValidation.MAX_PAGE);
        String nextCursor = cursorMode && hasNext ? rows.get(resolvedSize - 1).cursor().encode(cursorScope) : null;
        return new ListingDtos.ListingPageDto(rows.stream().limit(resolvedSize).map(ListingRow::item).toList(),
                resolvedPage, resolvedSize, totalElements, totalPages, hasNext, nextCursor);
    }

    @Transactional(readOnly = true)
    public ListingDtos.ListingDetailDto getListingDetail(
            UUID listingId,
            Jwt jwt,
            boolean isActiveMember,
            Double lat,
            Double lng
    ) {
        if (listingId == null) {
            throw new AuthFailure(400, "INVALID_INPUT", "Mã tin đăng không hợp lệ.");
        }
        if (lat != null || lng != null) {
            ListingValidation.validateCoordinates(lat, lng);
        }

        Instant now = lifecycleHelper.now();

        List<DetailRow> rows = db.query(
                """
                SELECT
                    t.ma_tin,
                    t.nguoi_dang_id,
                    t.tieu_de,
                    t.mo_ta,
                    t.tinh_trang,
                    t.gia_vnd,
                    t.hinh_thuc,
                    t.trang_thai,
                    t.ma_danh_muc,
                    dm.ten AS category_name,
                    dm.danh_muc_cha_id AS category_parent_id,
                    dm.mo_ta AS category_description,
                    t.ma_mon_hoc,
                    t.ten_mon_hoc,
                    t.tac_gia,
                    t.ma_khu_vuc,
                    k.ten AS location_name,
                    t.khu_vuc,
                    COALESCE(t.vi_do, k.vi_do) AS resolved_lat,
                    COALESCE(t.kinh_do, k.kinh_do) AS resolved_lng,
                    t.hinh_anh,
                    t.published_at,
                    t.expires_at,
                    t.so_lan_gia_han,
                    t.closed_at,
                    t.ly_do_an,
                    t.created_at,
                    t.updated_at,
                    t.version,
                    u.ho_ten AS seller_display_name,
                    u.diem_uy_tin AS seller_reputation_score,
                    u.avatar_updated_at AS seller_avatar_updated_at,
                    u.trang_thai_tai_khoan AS seller_account_status,
                    seller_stats.avg_rating AS seller_avg_rating,
                    COALESCE(seller_stats.review_count, 0) AS seller_review_count
                FROM tin_dangs t
                JOIN thanh_viens u ON u.user_id = t.nguoi_dang_id
                LEFT JOIN danh_mucs dm ON dm.ma_danh_muc = t.ma_danh_muc
                LEFT JOIN khu_vucs k ON k.ma_khu_vuc = t.ma_khu_vuc
                LEFT JOIN LATERAL (
                    SELECT
                        AVG(dg.so_sao)::double precision AS avg_rating,
                        COUNT(*)::int AS review_count
                    FROM danh_gias dg
                    WHERE dg.nguoi_bi_danh_gia_id = t.nguoi_dang_id
                      AND dg.trang_thai = 'CHAP_NHAN'
                ) seller_stats ON TRUE
                WHERE t.ma_tin = ?
                """,
                (rs, rowNum) -> mapDetailRow(rs),
                listingId
        );

        if (rows.isEmpty()) {
            throw new AuthFailure(404, "LISTING_NOT_FOUND", "Tin đăng không tồn tại hoặc đã bị gỡ bỏ.");
        }

        DetailRow row = rows.getFirst();
        UUID viewerId = ListingValidation.optionalUserId(jwt);
        boolean isOwner = viewerId != null && viewerId.equals(row.sellerId());
        boolean expiredPublic = ListingLifecycleHelper.isExpired(row.status(), row.expiresAt(), now);
        String effectiveStatus = expiredPublic ? ListingDtos.ListingStatus.HET_HAN.name() : row.status();

        boolean sellerActive = "HOAT_DONG".equals(row.sellerAccountStatus());
        boolean sellerRestricted = "BI_KHOA".equals(row.sellerAccountStatus())
                || "VO_HIEU_HOA".equals(row.sellerAccountStatus());
        if (!isOwner) {
            boolean publiclyVisible = ListingDtos.ListingStatus.isPubliclyVisible(effectiveStatus);
            if (sellerRestricted || !publiclyVisible) {
                throw new AuthFailure(404, "LISTING_NOT_FOUND", "Tin đăng không tồn tại hoặc đã bị gỡ bỏ.");
            }
        }

        List<ListingDtos.ListingItemSummaryDto> linkedItems = db.query(
                """
                SELECT dv.ma_vat, dv.ten, dv.tinh_trang, dv.trang_thai, dv.hinh_anh
                FROM tin_dang_do_vat tdv
                JOIN do_vats dv ON dv.ma_vat = tdv.ma_vat
                WHERE tdv.ma_tin = ?
                ORDER BY dv.created_at ASC, dv.ma_vat ASC
                """,
                (rs, rowNum) -> new ListingDtos.ListingItemSummaryDto(
                        rs.getObject("ma_vat", UUID.class),
                        rs.getString("ten"),
                        rs.getString("tinh_trang"),
                        rs.getString("trang_thai"),
                        extractStringArray(rs, "hinh_anh")
                ),
                listingId
        );

        boolean hasUnavailableItems = linkedItems.stream()
                .anyMatch(item -> !"KHA_DUNG".equals(item.status()));

        TransactionStats txStats = db.queryForObject(
                """
                SELECT
                    COUNT(*) FILTER (WHERE trang_thai = 'YEU_CAU')::int AS pending_request_count,
                    COUNT(*) FILTER (WHERE trang_thai IN ('GIU_CHO', 'DANG_GIAO', 'CHO_XAC_NHAN', 'CHO_XU_LY'))::int AS active_tx_count,
                    COUNT(*)::int AS total_tx_count
                FROM giao_dichs
                WHERE ma_tin = ?
                """,
                (rs, rowNum) -> new TransactionStats(
                        rs.getInt("pending_request_count"),
                        rs.getInt("active_tx_count"),
                        rs.getInt("total_tx_count")
                ),
                listingId
        );
        int pendingRequestCount = txStats != null ? txStats.pendingRequestCount() : 0;
        boolean hasActiveTx = txStats != null && txStats.activeTxCount() > 0;
        int totalTxCount = txStats != null ? txStats.totalTxCount() : 0;

        Double distanceKm = null;
        if (lat != null && lng != null && row.latitude() != null && row.longitude() != null) {
            distanceKm = ListingValidation.roundDistanceKm(
                    ListingValidation.haversineKm(lat, lng, row.latitude(), row.longitude())
            );
        }

        int itemCount = linkedItems.size();
        boolean isCombo = ListingDtos.ListingType.BAN_COMBO.name().equals(row.listingType()) || itemCount >= 2;
        boolean isFree = row.priceVnd() == 0;
        boolean renewalReminderDue = ListingLifecycleHelper.isRenewalReminderDue(effectiveStatus, row.expiresAt(), now);

        // Participant-only deep-link to active transaction when listing is GIU_CHO (null for outsiders — Zero-PII)
        UUID activeTransactionId = null;
        if (viewerId != null && ListingDtos.ListingStatus.GIU_CHO.name().equals(effectiveStatus)) {
            List<UUID> txRows = db.queryForList(
                    """
                    SELECT ma_giao_dich
                    FROM giao_dichs
                    WHERE ma_tin = ?
                      AND (nguoi_ban_id = ? OR nguoi_mua_id = ?)
                      AND trang_thai IN ('GIU_CHO', 'DANG_GIAO', 'CHO_XAC_NHAN', 'CHO_XU_LY')
                    ORDER BY thoi_diem_tao DESC
                    LIMIT 1
                    """,
                    UUID.class,
                    listingId,
                    viewerId,
                    viewerId
            );
            if (!txRows.isEmpty()) {
                activeTransactionId = txRows.getFirst();
            }
        }

        ListingDtos.ListingSummaryDto summary = new ListingDtos.ListingSummaryDto(
                row.id(),
                row.title(),
                row.description(),
                row.condition(),
                row.priceVnd(),
                row.listingType(),
                isCombo,
                isFree,
                effectiveStatus,
                row.categoryId(),
                row.categoryName(),
                row.courseCode(),
                row.courseName(),
                row.author(),
                row.locationCode(),
                row.locationName(),
                row.locationText(),
                row.latitude(),
                row.longitude(),
                distanceKm,
                row.images().isEmpty() ? null : row.images().getFirst(),
                row.images(),
                itemCount,
                row.seller(),
                hasUnavailableItems,
                row.publishedAt(),
                row.expiresAt(),
                renewalReminderDue,
                row.renewalCount(),
                row.createdAt(),
                row.updatedAt(),
                row.version(),
                activeTransactionId
        );

        ListingDtos.ListingCategoryDto category = row.categoryId() != null
                ? new ListingDtos.ListingCategoryDto(
                        row.categoryId(),
                        row.categoryName(),
                        row.categoryParentId(),
                        row.categoryDescription()
                )
                : null;

        boolean isPublic = ListingDtos.ListingStatus.CONG_KHAI.name().equals(effectiveStatus);
        boolean isReserved = ListingDtos.ListingStatus.GIU_CHO.name().equals(effectiveStatus);
        boolean isDraft = ListingDtos.ListingStatus.NHAP.name().equals(effectiveStatus);
        boolean isPendingModeration = ListingDtos.ListingStatus.CHO_DUYET.name().equals(effectiveStatus);
        boolean isWithdrawn = ListingDtos.ListingStatus.DA_RUT.name().equals(effectiveStatus);
        boolean isExpired = ListingDtos.ListingStatus.HET_HAN.name().equals(effectiveStatus);
        boolean isLockedStatus = isReserved
                || ListingDtos.ListingStatus.KET_THUC.name().equals(effectiveStatus)
                || ListingDtos.ListingStatus.AN.name().equals(effectiveStatus);
        boolean ownerCanMutate = isOwner && isActiveMember;
        boolean buyerCanInteract = !isOwner && sellerActive && (jwt == null || isActiveMember);

        Integer viewerAgreedPriceVnd = null;
        UUID viewerConversationId = null;
        UUID viewerPendingOrderId = null;
        UUID viewerActiveOrderId = null;
        if (viewerId != null && !isOwner) {
            List<Map<String, Object>> convRows = db.queryForList(
                    """
                    SELECT ma_hoi_thoai, gia_thoa_thuan
                    FROM hoi_thoais
                    WHERE ma_tin = ? AND nguoi_mua_id = ? AND nguoi_ban_id = ?
                    LIMIT 1
                    """,
                    listingId,
                    viewerId,
                    row.sellerId()
            );
            if (!convRows.isEmpty()) {
                Map<String, Object> convRow = convRows.getFirst();
                viewerConversationId = (UUID) convRow.get("ma_hoi_thoai");
                Object rawAgreed = convRow.get("gia_thoa_thuan");
                if (!isFree && rawAgreed instanceof Number num) {
                    int candidatePrice = num.intValue();
                    if (candidatePrice > 0 && candidatePrice <= row.priceVnd()) {
                        viewerAgreedPriceVnd = candidatePrice;
                    }
                }
            }

            List<Map<String, Object>> orderRows = db.queryForList(
                    """
                    SELECT ma_giao_dich, trang_thai
                    FROM giao_dichs
                    WHERE ma_tin = ?
                      AND nguoi_mua_id = ?
                      AND trang_thai IN ('YEU_CAU', 'GIU_CHO', 'DANG_GIAO', 'CHO_XAC_NHAN', 'CHO_XU_LY')
                    ORDER BY CASE WHEN trang_thai = 'YEU_CAU' THEN 1 ELSE 0 END, thoi_diem_tao DESC
                    LIMIT 2
                    """,
                    listingId,
                    viewerId
            );
            for (Map<String, Object> orderRow : orderRows) {
                String orderStatus = String.valueOf(orderRow.get("trang_thai"));
                UUID orderId = (UUID) orderRow.get("ma_giao_dich");
                if ("YEU_CAU".equals(orderStatus) && viewerPendingOrderId == null) {
                    viewerPendingOrderId = orderId;
                } else if (!"YEU_CAU".equals(orderStatus) && viewerActiveOrderId == null) {
                    viewerActiveOrderId = orderId;
                }
            }
        }

        ListingDtos.ListingViewerContextDto viewer = new ListingDtos.ListingViewerContextDto(
                isOwner,
                ownerCanMutate && !isLockedStatus && !hasActiveTx,
                ownerCanMutate && !isLockedStatus && (isPublic || isPendingModeration) && !hasActiveTx,
                ownerCanMutate && !isLockedStatus && !hasActiveTx && totalTxCount == 0,
                ownerCanMutate && !isLockedStatus && !hasActiveTx && (isDraft || isWithdrawn || isExpired),
                ownerCanMutate && !isLockedStatus && !hasActiveTx && (isPublic || isExpired),
                buyerCanInteract && isPublic && !isFree && !hasUnavailableItems,
                buyerCanInteract && isPublic && !hasUnavailableItems,
                buyerCanInteract && (isPublic || isReserved),
                viewerAgreedPriceVnd,
                viewerConversationId,
                viewerPendingOrderId,
                viewerActiveOrderId
        );

        String hiddenReason = isOwner ? row.hiddenReason() : null;

        return ListingDtos.ListingDetailDto.fromSummary(
                summary,
                category,
                linkedItems,
                viewer,
                pendingRequestCount,
                row.closedAt(),
                hiddenReason
        );
    }

    private ListingDtos.CategoryTreeNodeDto buildTreeNode(
            ListingDtos.ListingCategoryDto node,
            Map<String, List<ListingDtos.ListingCategoryDto>> childrenByParent,
            Set<String> visiting
    ) {
        if (!visiting.add(node.id())) {
            return new ListingDtos.CategoryTreeNodeDto(
                    node.id(),
                    node.name(),
                    node.parentId(),
                    node.description(),
                    List.of()
            );
        }
        List<ListingDtos.ListingCategoryDto> directChildren = childrenByParent.getOrDefault(node.id(), List.of());
        List<ListingDtos.CategoryTreeNodeDto> childNodes = new ArrayList<>(directChildren.size());
        for (ListingDtos.ListingCategoryDto child : directChildren) {
            childNodes.add(buildTreeNode(child, childrenByParent, visiting));
        }
        visiting.remove(node.id());
        return new ListingDtos.CategoryTreeNodeDto(
                node.id(),
                node.name(),
                node.parentId(),
                node.description(),
                List.copyOf(childNodes)
        );
    }

    private Coordinates findLocationCoordinates(String locationCode) {
        List<Coordinates> rows = db.query(
                "SELECT vi_do, kinh_do FROM khu_vucs WHERE ma_khu_vuc = ? AND hien_thi = TRUE",
                (rs, rowNum) -> new Coordinates(rs.getDouble("vi_do"), rs.getDouble("kinh_do")),
                locationCode
        );
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private ListingDtos.ListingSummaryDto mapSummaryRow(
            ResultSet rs,
            Instant now,
            boolean hasUnavailableItems
    ) throws SQLException {
        List<String> images = extractStringArray(rs, "hinh_anh");
        String listingType = rs.getString("hinh_thuc");
        int priceVnd = rs.getInt("gia_vnd");
        int itemCount = rs.getInt("item_count");
        boolean isCombo = ListingDtos.ListingType.BAN_COMBO.name().equals(listingType) || itemCount >= 2;
        boolean isFree = priceVnd == 0;
        String status = rs.getString("trang_thai");
        Instant publishedAt = getOptionalInstant(rs, "published_at");
        Instant expiresAt = getOptionalInstant(rs, "expires_at");
        Double rawDistance = getOptionalDouble(rs, "distance_km");
        Double roundedDistance = rawDistance != null ? ListingValidation.roundDistanceKm(rawDistance) : null;

        int reviewCount = rs.getInt("seller_review_count");
        Double rawAvgRating = getOptionalDouble(rs, "seller_avg_rating");
        Double roundedAvgRating = (reviewCount > 0 && rawAvgRating != null)
                ? roundTwoDecimals(rawAvgRating)
                : null;

        UUID sellerId = rs.getObject("nguoi_dang_id", UUID.class);
        ListingDtos.SellerPublicSummaryDto seller = new ListingDtos.SellerPublicSummaryDto(
                sellerId,
                rs.getString("seller_display_name"),
                rs.getInt("seller_reputation_score"),
                roundedAvgRating,
                reviewCount,
                AvatarUrlHelper.format(sellerId, rs.getTimestamp("seller_avatar_updated_at"))
        );

        return new ListingDtos.ListingSummaryDto(
                rs.getObject("ma_tin", UUID.class),
                rs.getString("tieu_de"),
                rs.getString("mo_ta"),
                rs.getString("tinh_trang"),
                priceVnd,
                listingType,
                isCombo,
                isFree,
                status,
                rs.getString("ma_danh_muc"),
                rs.getString("category_name"),
                rs.getString("ma_mon_hoc"),
                rs.getString("ten_mon_hoc"),
                rs.getString("tac_gia"),
                rs.getString("ma_khu_vuc"),
                rs.getString("location_name"),
                rs.getString("khu_vuc"),
                getOptionalDouble(rs, "resolved_lat"),
                getOptionalDouble(rs, "resolved_lng"),
                roundedDistance,
                images.isEmpty() ? null : images.getFirst(),
                images,
                itemCount,
                seller,
                hasUnavailableItems,
                publishedAt,
                expiresAt,
                ListingLifecycleHelper.isRenewalReminderDue(status, expiresAt, now),
                rs.getInt("so_lan_gia_han"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                rs.getLong("version")
        );
    }

    private DetailRow mapDetailRow(ResultSet rs) throws SQLException {
        int reviewCount = rs.getInt("seller_review_count");
        Double rawAvgRating = getOptionalDouble(rs, "seller_avg_rating");
        Double roundedAvgRating = (reviewCount > 0 && rawAvgRating != null)
                ? roundTwoDecimals(rawAvgRating)
                : null;

        UUID sellerId = rs.getObject("nguoi_dang_id", UUID.class);
        ListingDtos.SellerPublicSummaryDto seller = new ListingDtos.SellerPublicSummaryDto(
                sellerId,
                rs.getString("seller_display_name"),
                rs.getInt("seller_reputation_score"),
                roundedAvgRating,
                reviewCount,
                AvatarUrlHelper.format(sellerId, rs.getTimestamp("seller_avatar_updated_at"))
        );

        return new DetailRow(
                rs.getObject("ma_tin", UUID.class),
                sellerId,
                rs.getString("tieu_de"),
                rs.getString("mo_ta"),
                rs.getString("tinh_trang"),
                rs.getInt("gia_vnd"),
                rs.getString("hinh_thuc"),
                rs.getString("trang_thai"),
                rs.getString("ma_danh_muc"),
                rs.getString("category_name"),
                rs.getString("category_parent_id"),
                rs.getString("category_description"),
                rs.getString("ma_mon_hoc"),
                rs.getString("ten_mon_hoc"),
                rs.getString("tac_gia"),
                rs.getString("ma_khu_vuc"),
                rs.getString("location_name"),
                rs.getString("khu_vuc"),
                getOptionalDouble(rs, "resolved_lat"),
                getOptionalDouble(rs, "resolved_lng"),
                extractStringArray(rs, "hinh_anh"),
                getOptionalInstant(rs, "published_at"),
                getOptionalInstant(rs, "expires_at"),
                rs.getInt("so_lan_gia_han"),
                getOptionalInstant(rs, "closed_at"),
                rs.getString("ly_do_an"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant(),
                rs.getLong("version"),
                rs.getString("seller_account_status"),
                seller
        );
    }

    private static String normalizeType(String type) {
        String trimmed = trimToNull(type);
        if (trimmed == null) {
            return null;
        }
        String upper = trimmed.toUpperCase(Locale.ROOT);
        return switch (upper) {
            case "SINGLE", "BAN_LE" -> "SINGLE";
            case "COMBO", "BAN_COMBO" -> "COMBO";
            case "FREE", "CHO_TANG" -> "FREE";
            default -> throw new AuthFailure(
                    400,
                    "INVALID_INPUT",
                    "Loại tin đăng không hợp lệ. Giá trị hợp lệ: SINGLE, COMBO, FREE, BAN_LE, BAN_COMBO, CHO_TANG."
            );
        };
    }

    private static String normalizeSort(String sort) {
        String trimmed = trimToNull(sort);
        if (trimmed == null) {
            return "newest";
        }
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (!"newest".equals(lower)
                && !"price_asc".equals(lower)
                && !"price_desc".equals(lower)
                && !"distance_asc".equals(lower)) {
            throw new AuthFailure(
                    400,
                    "INVALID_INPUT",
                    "Tiêu chí sắp xếp không hợp lệ. Giá trị hợp lệ: newest, price_asc, price_desc, distance_asc."
            );
        }
        return lower;
    }

    private static String buildOrderByClause(String sort, String prefix) {
        return switch (sort) {
            case "price_asc" ->
                    prefix + "gia_vnd ASC, COALESCE(" + prefix + "published_at, " + prefix + "created_at) DESC, " + prefix + "ma_tin DESC";
            case "price_desc" ->
                    prefix + "gia_vnd DESC, COALESCE(" + prefix + "published_at, " + prefix + "created_at) DESC, " + prefix + "ma_tin DESC";
            case "distance_asc" ->
                    prefix + "distance_km ASC NULLS LAST, COALESCE(" + prefix + "published_at, " + prefix + "created_at) DESC, " + prefix + "ma_tin DESC";
            default ->
                    "COALESCE(" + prefix + "published_at, " + prefix + "created_at) DESC, " + prefix + "ma_tin DESC";
        };
    }

    private static String trimToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.strip();
    }

    private static String toContainsPattern(String raw) {
        String escaped = raw
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }

    private static List<String> extractStringArray(ResultSet rs, String column) throws SQLException {
        Array sqlArray = rs.getArray(column);
        if (sqlArray == null) {
            return List.of();
        }
        Object obj = sqlArray.getArray();
        if (obj instanceof String[] arr) {
            List<String> list = new ArrayList<>(arr.length);
            for (String item : arr) {
                if (item != null) {
                    list.add(item);
                }
            }
            return List.copyOf(list);
        }
        if (obj instanceof Object[] arr) {
            List<String> list = new ArrayList<>(arr.length);
            for (Object item : arr) {
                if (item != null) {
                    list.add(item.toString());
                }
            }
            return List.copyOf(list);
        }
        return List.of();
    }

    private static Instant getOptionalInstant(ResultSet rs, String column) throws SQLException {
        Timestamp ts = rs.getTimestamp(column);
        return ts != null ? ts.toInstant() : null;
    }

    private static Double getOptionalDouble(ResultSet rs, String column) throws SQLException {
        double value = rs.getDouble(column);
        return rs.wasNull() ? null : value;
    }

    private static double roundTwoDecimals(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    private record Coordinates(double latitude, double longitude) {
    }

    private record TransactionStats(int pendingRequestCount, int activeTxCount, int totalTxCount) {
    }

    private record DetailRow(
            UUID id,
            UUID sellerId,
            String title,
            String description,
            String condition,
            int priceVnd,
            String listingType,
            String status,
            String categoryId,
            String categoryName,
            String categoryParentId,
            String categoryDescription,
            String courseCode,
            String courseName,
            String author,
            String locationCode,
            String locationName,
            String locationText,
            Double latitude,
            Double longitude,
            List<String> images,
            Instant publishedAt,
            Instant expiresAt,
            int renewalCount,
            Instant closedAt,
            String hiddenReason,
            Instant createdAt,
            Instant updatedAt,
            long version,
            String sellerAccountStatus,
            ListingDtos.SellerPublicSummaryDto seller
    ) {
    }
}
