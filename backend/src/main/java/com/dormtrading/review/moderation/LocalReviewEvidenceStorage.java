package com.dormtrading.review.moderation;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "storage.backend", havingValue = "local", matchIfMissing = true)
public class LocalReviewEvidenceStorage implements ReviewEvidenceStorage {

    private final Path rootDir;

    public LocalReviewEvidenceStorage(@Value("${app.reviews.evidence-dir:.local/review-evidence}") String storageDir) {
        this.rootDir = Paths.get(storageDir).toAbsolutePath().normalize();
    }

    static void validateSafeKey(String storageKey) {
        if (storageKey == null || storageKey.isBlank()
                || storageKey.contains("\\")
                || storageKey.startsWith("/")
                || storageKey.contains("\0")) {
            throw invalidKey();
        }
        for (String segment : storageKey.split("/", -1)) {
            if (segment.isEmpty() || ".".equals(segment) || "..".equals(segment)) {
                throw invalidKey();
            }
        }
    }

    public Path resolveSafePath(String storageKey) {
        validateSafeKey(storageKey);
        Path resolved = rootDir.resolve(storageKey).normalize();
        if (!resolved.startsWith(rootDir) || resolved.equals(rootDir)) {
            throw invalidKey();
        }
        Path current = rootDir;
        for (Path segment : rootDir.relativize(resolved)) {
            current = current.resolve(segment);
            if (Files.isSymbolicLink(current)) {
                throw invalidKey();
            }
        }
        return resolved;
    }

    @Override
    public void store(String storageKey, byte[] content) {
        Path target = resolveSafePath(storageKey);
        try {
            Files.createDirectories(target.getParent());
            Files.write(target, content, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING,
                    StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
        } catch (IOException e) {
            throw new ReviewModerationFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE",
                    "Không thể lưu tệp bằng chứng lúc này. Vui lòng thử lại.");
        }
    }

    @Override
    public Resource loadAsResource(String storageKey) {
        Path target = resolveSafePath(storageKey);
        try {
            if (Files.readAttributes(target, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS).isRegularFile()) {
                if (!Files.isReadable(target)) {
                    throw readUnavailable();
                }
                return new FileSystemResource(target);
            }
        } catch (NoSuchFileException ignored) {
            // Absent file and non-regular file both mean there is no downloadable evidence.
        } catch (IOException e) {
            throw readUnavailable();
        }
        throw new ReviewModerationFailure(404, "EVIDENCE_NOT_FOUND", "Không tìm thấy tệp bằng chứng.");
    }

    @Override
    public void deleteQuietly(String storageKey) {
        try {
            Path target = resolveSafePath(storageKey);
            Files.deleteIfExists(target);
        } catch (RuntimeException | IOException ignored) {
            // Best-effort cleanup on rollback
        }
    }

    private static ReviewModerationFailure invalidKey() {
        return new ReviewModerationFailure(400, "INVALID_MEDIA", "Đường dẫn tệp bằng chứng không hợp lệ.");
    }

    private static ReviewModerationFailure readUnavailable() {
        return new ReviewModerationFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE",
                "Không thể đọc tệp bằng chứng lúc này. Vui lòng thử lại.");
    }
}
