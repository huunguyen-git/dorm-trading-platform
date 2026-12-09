package com.dormtrading.gov;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

/**
 * Local disk storage for private report evidence images.
 * Enforces strict path-traversal validation on every key.
 */
@Component
@ConditionalOnProperty(name = "storage.backend", havingValue = "local", matchIfMissing = true)
public class LocalReportEvidenceStorage implements ReportEvidenceStorage {

    private final Path rootDir;

    public LocalReportEvidenceStorage(@Value("${app.reports.evidence-dir:.local/report-evidence}") String storageDir) {
        this.rootDir = Paths.get(storageDir).toAbsolutePath().normalize();
    }

    static void validateSafeKey(String storageKey) {
        if (storageKey == null || storageKey.isBlank()
                || storageKey.contains("\\")
                || storageKey.startsWith("/")
                || storageKey.contains("\0")) {
            throw new GovernanceFailure(400, "INVALID_MEDIA", "Đường dẫn tệp bằng chứng không hợp lệ.");
        }
        for (String segment : storageKey.split("/", -1)) {
            if (segment.isEmpty() || ".".equals(segment) || "..".equals(segment)) {
                throw new GovernanceFailure(400, "INVALID_MEDIA", "Đường dẫn tệp bằng chứng không hợp lệ.");
            }
        }
    }

    public Path resolveSafePath(String storageKey) {
        validateSafeKey(storageKey);
        Path resolved = rootDir.resolve(storageKey).normalize();
        if (!resolved.startsWith(rootDir) || resolved.equals(rootDir)) {
            throw new GovernanceFailure(400, "INVALID_MEDIA", "Đường dẫn tệp bằng chứng không hợp lệ.");
        }
        return resolved;
    }

    @Override
    public void store(String storageKey, byte[] content) {
        Path target = resolveSafePath(storageKey);
        try {
            Path parent = target.getParent();
            if (parent != null) {
                Files.createDirectories(parent);
            }
            Files.write(target, content);
        } catch (IOException e) {
            throw new GovernanceFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE",
                    "Không thể lưu tệp bằng chứng lúc này. Vui lòng thử lại.");
        }
    }

    @Override
    public Resource loadAsResource(String storageKey) {
        Path target = resolveSafePath(storageKey);
        if (!Files.isRegularFile(target) || !Files.isReadable(target)) {
            throw new GovernanceFailure(404, "EVIDENCE_NOT_FOUND", "Không tìm thấy tệp bằng chứng.");
        }
        return new FileSystemResource(target);
    }

    @Override
    public void delete(String storageKey) {
        try {
            Files.deleteIfExists(resolveSafePath(storageKey));
        } catch (IOException e) {
            throw new IllegalStateException("Cannot delete report evidence", e);
        }
    }
}
