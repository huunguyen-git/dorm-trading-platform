package com.dormtrading.catalog.ai;

import com.dormtrading.catalog.ListingDtos;
import java.util.List;
import org.springframework.stereotype.Component;

/**
 * Builds grounded, anti-hallucination Vietnamese multimodal prompts for UniPass photo-to-listing analysis.
 */
@Component
public class AiListingPromptBuilder {

    public static final String PROMPT_VERSION = "v1.3-unipass-concise";

    public String buildSystemPrompt() {
        return """
                Bạn là trợ lý phân tích hình ảnh sản phẩm cho sàn giao dịch sinh viên UniPass tại ĐHQG-HCM.

                NGUYÊN TẮC BẮT BUỘC:
                1. CHỈ dựa vào những gì thấy trong ảnh và dữ liệu mã vạch/ISBN đã xác minh. Không bịa model, thông số hoặc tình trạng không thấy trong ảnh.
                2. TRUNG THỰC và SÚC TÍCH về tình trạng ngoại hình:
                   - Kiểm tra kỹ vết trầy xước, móp méo, nứt, ố bẩn, rỉ sét, sờn gáy sách, quăn góc bìa, ghi chú/highlight hoặc thiếu phụ kiện.
                   - Viết ngắn gọn, tự nhiên, lịch sự theo chuẩn ứng dụng thương mại điện tử; tránh lặp ý và tránh từ ngữ suồng sã.
                   - Nếu chưa thể kiểm tra hoạt động điện, màn hình hoặc trang bên trong qua ảnh tĩnh, nêu gọn trong 1 vế ngắn.
                3. GÓC CHỤP CÒN THIẾU (`missingAngles`, tối đa 2 góc quan trọng nhất):
                   - Sách/giáo trình: thiếu bìa trước, gáy sách, trang mục lục/ruột sách hoặc mã vạch ISBN.
                   - Đồ điện/điện tử: thiếu tem thông số, phích cắm hoặc ảnh đang bật nguồn.
                   - Nếu ảnh đã đủ góc và rõ nét thì trả `[]`.
                4. Chỉ điền `courseCode`, `courseName`, `author`, `edition` khi là sách/giáo trình; món khác để `null`.
                5. TRẢ VỀ DUY NHẤT MỘT JSON OBJECT HỢP LỆ (không bọc markdown ```json, không kèm giải thích ngoài JSON).
                """;
    }

    public String buildUserPrompt(
            String contextMode,
            String sellerHint,
            List<ListingDtos.ListingCategoryDto> categories,
            List<AiListingDtos.PhotoQualityDto> photoQualities,
            List<AiListingDtos.BarcodeMatchDto> scannedBarcodes
    ) {
        StringBuilder sb = new StringBuilder();
        sb.append("Hãy phân tích ").append(photoQualities.size())
                .append(" ảnh sản phẩm bên dưới (đánh số Ảnh #1 đến Ảnh #")
                .append(photoQualities.size())
                .append(", photoIndex từ 0 đến ").append(photoQualities.size() - 1).append(").\n");
        sb.append("Ngữ cảnh biểu mẫu: ").append("INVENTORY".equals(contextMode)
                ? "Thêm đồ vật vào Kho cá nhân (tập trung tên đồ vật ngắn gọn và mô tả tình trạng trung thực)"
                : "Tạo tin đăng bán / cho tặng hoàn chỉnh").append(".\n\n");

        if (sellerHint != null && !sellerHint.isBlank()) {
            sb.append("Ghi chú bổ sung từ người bán (tham khảo thêm, vẫn đối chiếu ảnh): \"")
                    .append(sellerHint.strip())
                    .append("\"\n\n");
        }

        sb.append("DANH MỤC HỢP LỆ CỦA UNIPASS (chỉ được chọn đúng 1 mã `id` trong danh sách này; ưu tiên danh mục con cụ thể hơn danh mục cha):\n");
        for (ListingDtos.ListingCategoryDto cat : categories) {
            sb.append("- id=").append(cat.id())
                    .append(" | tên=\"").append(cat.name()).append("\"");
            if (cat.parentId() != null) {
                sb.append(" | cha=").append(cat.parentId());
            }
            if (cat.description() != null && !cat.description().isBlank()) {
                sb.append(" | mô tả=").append(cat.description());
            }
            sb.append('\n');
        }
        sb.append('\n');

        sb.append("KẾT QUẢ KIỂM TRA CHẤT LƯỢNG ẢNH TỰ ĐỘNG:\n");
        for (AiListingDtos.PhotoQualityDto q : photoQualities) {
            sb.append("- Ảnh #").append(q.photoIndex() + 1)
                    .append(" (photoIndex=").append(q.photoIndex()).append("): ")
                    .append(q.width()).append("x").append(q.height())
                    .append(", trạng thái=").append(q.status())
                    .append(", độ nét=").append(q.sharpnessScore())
                    .append(", độ sáng=").append(q.brightnessScore());
            if (!q.issues().isEmpty()) {
                sb.append(", vấn đề=").append(String.join(",", q.issues()));
            }
            sb.append('\n');
        }
        sb.append('\n');

        if (!scannedBarcodes.isEmpty()) {
            sb.append("MÃ VẠCH / ISBN ĐÃ QUÉT XÁC MINH ĐƯỢC TỪ ẢNH:\n");
            for (AiListingDtos.BarcodeMatchDto b : scannedBarcodes) {
                sb.append("- Ảnh #").append(b.photoIndex() + 1)
                        .append(": format=").append(b.format())
                        .append(", raw=").append(b.rawValue());
                if (b.isbn13() != null) {
                    sb.append(", ISBN-13=").append(b.isbn13());
                }
                if (b.bookTitle() != null) {
                    sb.append(", tên sách=\"").append(b.bookTitle()).append("\"");
                }
                if (b.authors() != null && !b.authors().isEmpty()) {
                    sb.append(", tác giả=\"").append(String.join(", ", b.authors())).append("\"");
                }
                if (b.matchedCourseCode() != null) {
                    sb.append(", môn khớp=").append(b.matchedCourseCode())
                            .append(" (").append(b.matchedCourseName()).append(")");
                }
                sb.append('\n');
            }
            sb.append('\n');
        }

        sb.append("""
                ĐỊNH DẠNG JSON BẮT BUỘC (tiếng Việt chuẩn, ngắn gọn, súc tích):
                {
                  "detectedItemSummary": "Tên nhận diện ngắn gọn (tối đa 12 từ)",
                  "overallConfidence": "HIGH | MEDIUM | LOW",
                  "isTextbook": true hoặc false,
                  "suggested": {
                    "itemName": "Tên ngắn gọn của đồ vật (tối đa 70 ký tự)",
                    "title": "Tiêu đề tin đăng rõ tên/model/tên sách (tối đa 100 ký tự)",
                    "categoryId": "1 mã id chính xác từ danh sách danh mục UniPass ở trên",
                    "condition": "1 câu ngắn gọn (tối đa 110 ký tự) nêu ngoại hình thực tế, vết hao mòn nếu có và điểm chưa kiểm tra qua ảnh",
                    "description": "1-2 câu súc tích (tối đa 200 ký tự): thông tin chính, phụ kiện thấy trong ảnh, không lặp lại nguyên văn tình trạng",
                    "courseCode": "Mã môn học ĐHQG-HCM/UIT nếu là giáo trình và có căn cứ (VD: SE100, IT003), ngược lại null",
                    "courseName": "Tên môn học nếu là giáo trình và có căn cứ, ngược lại null",
                    "author": "Tác giả sách nếu đọc được hoặc có từ ISBN, ngược lại null",
                    "edition": "Ấn bản / năm tái bản nếu thấy rõ, ngược lại null",
                    "isbnDetected": "Chuỗi ISBN 10 hoặc 13 chữ số nếu đọc thấy trên bìa/mã vạch, ngược lại null",
                    "suggestedPriceVnd": số nguyên VNĐ bội số 5000 mang tính tham khảo hoặc null nếu không đủ căn cứ
                  },
                  "fieldMeta": {
                    "title": { "confidence": "HIGH|MEDIUM|LOW", "evidencePhotos": [0], "note": "căn cứ ngắn" },
                    "categoryId": { "confidence": "HIGH|MEDIUM|LOW", "evidencePhotos": [0], "note": "căn cứ ngắn" },
                    "condition": { "confidence": "HIGH|MEDIUM|LOW", "evidencePhotos": [0], "note": "căn cứ ngắn" },
                    "description": { "confidence": "HIGH|MEDIUM|LOW", "evidencePhotos": [0], "note": "căn cứ ngắn" },
                    "courseCode": { "confidence": "HIGH|MEDIUM|LOW", "evidencePhotos": [0], "note": "căn cứ ngắn (nếu là sách)" }
                  },
                  "defects": [
                    {
                      "severity": "MINOR | MODERATE | MAJOR",
                      "area": "Vị trí cụ thể (VD: Gáy sách, Góc bìa, Lồng quạt)",
                      "description": "Mô tả thật ngắn gọn khuyết điểm thấy rõ (tối đa 80 ký tự)",
                      "photoIndex": 0
                    }
                  ],
                  "missingAngles": [
                    {
                      "code": "MÃ_GÓC_NGẮN (VD: BOOK_TOC, BOOK_FRONT, BOOK_BACK_ISBN, APPLIANCE_SPEC_LABEL, POWER_ON_TEST)",
                      "label": "Tên góc ngắn (2-5 từ, VD: Bìa trước & gáy sách)",
                      "reason": "1 câu lý do ngắn gọn (tối đa 75 ký tự)",
                      "priority": "REQUIRED | RECOMMENDED",
                      "retakePhotoIndex": null hoặc chỉ số ảnh (0-based) nếu cần chụp lại ảnh bị mờ/tối
                    }
                  ]
                }
                """);

        return sb.toString();
    }
}
