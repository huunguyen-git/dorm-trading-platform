package com.dormtrading.review.moderation;

import io.minio.BucketExistsArgs;
import io.minio.GetObjectArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import io.minio.errors.ErrorResponseException;
import java.io.ByteArrayInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

/** Private S3/MinIO storage for complaint evidence. */
@Component
@ConditionalOnProperty(name = "storage.backend", havingValue = "s3")
public class S3ComplaintEvidenceStorage implements ReviewEvidenceStorage {

    private static final Logger log = LoggerFactory.getLogger(S3ComplaintEvidenceStorage.class);
    private static final long DEFAULT_MAX_EVIDENCE_SIZE_BYTES = 5L * 1024 * 1024;

    private final MinioClient client;
    private final String bucket;
    private final int readLimit;
    private volatile boolean bucketReady;

    @Autowired
    public S3ComplaintEvidenceStorage(
            @Value("${storage.s3.endpoint}") String endpoint,
            @Value("${storage.s3.access-key}") String accessKey,
            @Value("${storage.s3.secret-key}") String secretKey,
            @Value("${storage.s3.region:us-east-1}") String region,
            @Value("${storage.s3.buckets.complaint-evidence:complaint-evidence}") String bucket,
            @Value("${app.reviews.max-evidence-size-bytes:5242880}") long maxEvidenceSizeBytes
    ) {
        this(createClient(endpoint, accessKey, secretKey, region), bucket, maxEvidenceSizeBytes);
    }

    S3ComplaintEvidenceStorage(MinioClient client, String bucket, long maxEvidenceSizeBytes) {
        this.client = client;
        this.bucket = bucket;
        long maxBytes = maxEvidenceSizeBytes > 0 ? maxEvidenceSizeBytes : DEFAULT_MAX_EVIDENCE_SIZE_BYTES;
        // Read at most one extra byte so an oversized object is never returned truncated.
        this.readLimit = (int) Math.min(maxBytes, Integer.MAX_VALUE - 1L) + 1;
    }

    @Override
    public void store(String storageKey, byte[] content) {
        LocalReviewEvidenceStorage.validateSafeKey(storageKey);
        try {
            ensureBucketReady();
            client.putObject(PutObjectArgs.builder()
                    .bucket(bucket)
                    .object(storageKey)
                    .stream(new ByteArrayInputStream(content), content.length, -1)
                    .contentType("application/octet-stream")
                    .build());
        } catch (Exception e) {
            bucketReady = false;
            throw new ReviewModerationFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE",
                    "Không thể lưu tệp bằng chứng lúc này. Vui lòng thử lại.");
        }
    }

    @Override
    public Resource loadAsResource(String storageKey) {
        LocalReviewEvidenceStorage.validateSafeKey(storageKey);
        byte[] bytes;
        try (var stream = client.getObject(GetObjectArgs.builder().bucket(bucket).object(storageKey).build())) {
            bytes = stream.readNBytes(readLimit);
        } catch (ErrorResponseException e) {
            String code = errorCode(e);
            if ("NoSuchKey".equals(code) || "NoSuchBucket".equals(code)) {
                throw new ReviewModerationFailure(404, "EVIDENCE_NOT_FOUND", "Không tìm thấy tệp bằng chứng.");
            }
            throw readUnavailable();
        } catch (Exception e) {
            throw readUnavailable();
        }
        if (bytes.length == readLimit) {
            throw readUnavailable();
        }
        return new ByteArrayResource(bytes);
    }

    @Override
    public void deleteQuietly(String storageKey) {
        try {
            LocalReviewEvidenceStorage.validateSafeKey(storageKey);
            client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(storageKey).build());
        } catch (Exception e) {
            log.warn("Best-effort cleanup of complaint evidence failed ({})", e.getClass().getSimpleName());
        }
    }

    private void ensureBucketReady() throws Exception {
        if (bucketReady) {
            return;
        }
        synchronized (this) {
            if (bucketReady) {
                return;
            }
            if (!client.bucketExists(BucketExistsArgs.builder().bucket(bucket).build())) {
                try {
                    client.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
                } catch (ErrorResponseException e) {
                    if (!"BucketAlreadyOwnedByYou".equals(errorCode(e))) {
                        throw e;
                    }
                }
            }
            bucketReady = true;
        }
    }

    private static MinioClient createClient(String endpoint, String accessKey, String secretKey, String region) {
        MinioClient.Builder builder = MinioClient.builder().endpoint(endpoint).credentials(accessKey, secretKey);
        if (region != null && !region.isBlank()) {
            builder.region(region.strip());
        }
        return builder.build();
    }

    private static String errorCode(ErrorResponseException e) {
        return e.errorResponse() == null ? null : e.errorResponse().code();
    }

    private static ReviewModerationFailure readUnavailable() {
        return new ReviewModerationFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE",
                "Không thể đọc tệp bằng chứng lúc này. Vui lòng thử lại.");
    }
}
