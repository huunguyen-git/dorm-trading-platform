package com.dormtrading.catalog.ai;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * Maps textbook titles, ISBNs, and printed course codes to canonical UIT / ĐHQG-HCM courses
 * and appropriate UniPass textbook subcategories.
 */
@Component
public class CourseCatalogMatcher {

    private static final Pattern COURSE_CODE_PATTERN = Pattern.compile("\\b([A-Z]{2,4}\\d{3})\\b");

    public record CourseMatch(
            String courseCode,
            String courseName,
            String suggestedCategoryId
    ) {
    }

    private record CourseRule(
            String code,
            String name,
            String categoryId,
            List<String> keywords
    ) {
    }

    private static final List<CourseRule> UIT_VNU_COURSES = List.of(
            new CourseRule("SE100", "Phương pháp phát triển phần mềm hướng đối tượng", "GT_CNTT",
                    List.of("huong doi tuong", "object oriented", "ooad", "uml", "software engineering", "cong nghe phan mem", "sommerville", "larman")),
            new CourseRule("SE104", "Nhập môn Công nghệ phần mềm", "GT_CNTT",
                    List.of("nhap mon cong nghe phan mem", "cong nghe phan mem", "pressman", "software engineering")),
            new CourseRule("SE114", "Nhập môn Ứng dụng di động", "GT_CNTT",
                    List.of("ung dung di dong", "mobile application", "android", "react native", "flutter")),
            new CourseRule("IT001", "Nhập môn Lập trình", "GT_CNTT",
                    List.of("nhap mon lap trinh", "lap trinh c++", "c++ how to program", "ngon ngu lap trinh c")),
            new CourseRule("IT002", "Lập trình hướng đối tượng", "GT_CNTT",
                    List.of("lap trinh huong doi tuong", "oop", "effective java", "java programming")),
            new CourseRule("IT003", "Cấu trúc dữ liệu và giải thuật", "GT_CNTT",
                    List.of("cau truc du lieu", "giai thuat", "data structures", "algorithms", "cormen", "clrs")),
            new CourseRule("IT004", "Cơ sở dữ liệu", "GT_CNTT",
                    List.of("co so du lieu", "database system", "elmasri", "silberschatz", "sql")),
            new CourseRule("IT005", "Nhập môn Mạng máy tính", "GT_CNTT",
                    List.of("mang may tinh", "computer networking", "kurose", "tanenbaum")),
            new CourseRule("IT006", "Kiến trúc máy tính", "GT_CNTT",
                    List.of("kien truc may tinh", "computer organization", "patterson", "hennessy")),
            new CourseRule("IT007", "Hệ điều hành", "GT_CNTT",
                    List.of("he dieu hanh", "operating system", "silberschatz", "dinosaur")),
            new CourseRule("IT012", "Tổ chức và Cấu trúc máy tính II", "GT_CNTT",
                    List.of("to chuc va cau truc may tinh", "digital design", "harris")),
            new CourseRule("CS112", "Phân tích và thiết kế thuật toán", "GT_CNTT",
                    List.of("phan tich va thiet ke thuat toan", "algorithm design", "kleinberg")),
            new CourseRule("CS114", "Máy học", "GT_CNTT",
                    List.of("may hoc", "machine learning", "deep learning", "pattern recognition", "hands-on machine learning")),
            new CourseRule("NT106", "Lập trình mạng căn bản", "GT_CNTT",
                    List.of("lap trinh mang", "network programming")),
            new CourseRule("MA003", "Đại số tuyến tính", "GT_DAI_CUONG",
                    List.of("dai so tuyen tinh", "linear algebra", "strang", "david lay")),
            new CourseRule("MA004", "Cấu trúc rời rạc", "GT_DAI_CUONG",
                    List.of("cau truc roi rac", "toan roi rac", "discrete mathematics", "kenneth rosen")),
            new CourseRule("MA005", "Xác suất thống kê", "GT_DAI_CUONG",
                    List.of("xac suat thong ke", "probability and statistics", "walpole", "devore")),
            new CourseRule("MA006", "Giải tích", "GT_DAI_CUONG",
                    List.of("giai tich", "calculus", "james stewart", "toan cao cap")),
            new CourseRule("PH002", "Nhập môn Mạch số", "GT_DAI_CUONG",
                    List.of("mach so", "logic design", "vat ly dai cuong")),
            new CourseRule("SS004", "Kỹ năng nghề nghiệp", "GT_DAI_CUONG",
                    List.of("ky nang nghe nghiep")),
            new CourseRule("SS006", "Pháp luật đại cương", "GT_KINH_TE",
                    List.of("phap luat dai cuong", "luat kinh te")),
            new CourseRule("SS007", "Triết học Mác - Lênin", "GT_DAI_CUONG",
                    List.of("triet hoc mac", "mac lenin")),
            new CourseRule("SS008", "Kinh tế chính trị Mác - Lênin", "GT_KINH_TE",
                    List.of("kinh te chinh tri")),
            new CourseRule("SS009", "Chủ nghĩa xã hội khoa học", "GT_DAI_CUONG",
                    List.of("chu nghia xa hoi khoa hoc")),
            new CourseRule("SS010", "Lịch sử Đảng Cộng sản Việt Nam", "GT_DAI_CUONG",
                    List.of("lich su dang")),
            new CourseRule("EN004", "Anh văn 1", "GT_NGOAI_NGU",
                    List.of("toeic", "ielts", "cambridge", "english", "new headway", "life pre-intermediate", "hackers toeic", "ets toeic")),
            new CourseRule("ECO101", "Kinh tế học Vi mô / Vĩ mô", "GT_KINH_TE",
                    List.of("kinh te vi mo", "kinh te vi mo", "microeconomics", "macroeconomics", "mankiw", "nguyen ly ke toan"))
    );

    private static final Map<String, CourseRule> BY_CODE;

    static {
        Map<String, CourseRule> map = new java.util.LinkedHashMap<>();
        for (CourseRule rule : UIT_VNU_COURSES) {
            map.put(rule.code(), rule);
        }
        BY_CODE = Map.copyOf(map);
    }

    public Optional<CourseMatch> matchByCourseCode(String rawCode) {
        if (rawCode == null || rawCode.isBlank()) {
            return Optional.empty();
        }
        String normalized = rawCode.strip().toUpperCase(Locale.ROOT);
        CourseRule direct = BY_CODE.get(normalized);
        if (direct != null) {
            return Optional.of(new CourseMatch(direct.code(), direct.name(), direct.categoryId()));
        }
        Matcher matcher = COURSE_CODE_PATTERN.matcher(normalized);
        if (matcher.find()) {
            CourseRule extracted = BY_CODE.get(matcher.group(1));
            if (extracted != null) {
                return Optional.of(new CourseMatch(extracted.code(), extracted.name(), extracted.categoryId()));
            }
        }
        return Optional.empty();
    }

    public Optional<CourseMatch> matchByText(String... texts) {
        StringBuilder joined = new StringBuilder();
        if (texts != null) {
            for (String text : texts) {
                if (text != null && !text.isBlank()) {
                    if (!joined.isEmpty()) {
                        joined.append(' ');
                    }
                    joined.append(text);
                }
            }
        }
        if (joined.isEmpty()) {
            return Optional.empty();
        }

        // First look for an explicit printed course code (e.g. SE100, IT003, MA006)
        Matcher codeMatcher = COURSE_CODE_PATTERN.matcher(joined.toString().toUpperCase(Locale.ROOT));
        while (codeMatcher.find()) {
            CourseRule byCode = BY_CODE.get(codeMatcher.group(1));
            if (byCode != null) {
                return Optional.of(new CourseMatch(byCode.code(), byCode.name(), byCode.categoryId()));
            }
        }

        // Next match normalized accent-insensitive textbook keywords
        String folded = foldVietnamese(joined.toString());
        CourseRule bestRule = null;
        int bestLength = 0;
        for (CourseRule rule : UIT_VNU_COURSES) {
            for (String kw : rule.keywords()) {
                if (folded.contains(kw) && kw.length() > bestLength) {
                    bestRule = rule;
                    bestLength = kw.length();
                }
            }
        }
        if (bestRule != null) {
            return Optional.of(new CourseMatch(bestRule.code(), bestRule.name(), bestRule.categoryId()));
        }
        return Optional.empty();
    }

    static String foldVietnamese(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String decomposed = Normalizer.normalize(raw, Normalizer.Form.NFD);
        return decomposed
                .replaceAll("\\p{InCombiningDiacriticalMarks}+", "")
                .replace('đ', 'd')
                .replace('Đ', 'd')
                .toLowerCase(Locale.ROOT)
                .replaceAll("\\s+", " ")
                .strip();
    }
}
