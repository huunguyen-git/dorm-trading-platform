package com.dormtrading.gov;

import io.minio.BucketExistsArgs;
import io.minio.GetObjectArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import io.minio.errors.ErrorResponseException;
import java.io.ByteArrayInputStream;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

/**
 * MinIO / S3-compatible private object storage for report evidence (NFR-01).
 * Enabled when {@code storage.backend=s3} (e.g., Docker Compose / production deployments).
 */
@Component
@ConditionalOnProperty(name = "storage.backend", havingValue = "s3")
public class S3ReportEvidenceStorage implements ReportEvidenceStorage {

    private final MinioClient client;
    private final String bucket;
    private volatile boolean bucketReady;

    @Autowired
    public S3ReportEvidenceStorage(
            @Value("${storage.s3.endpoint}") String endpoint,
            @Value("${storage.s3.access-key}") String accessKey,
            @Value("${storage.s3.secret-key}") String secretKey,
            @Value("${storage.s3.buckets.report-evidence:report-evidence}") String bucket
    ) {
        this(
                MinioClient.builder().endpoint(endpoint).credentials(accessKey, secretKey).build(),
                bucket
        );
    }

    S3ReportEvidenceStorage(MinioClient client, String bucket) {
        this.client = client;
        this.bucket = bucket;
    }

    @Override
    public void store(String storageKey, byte[] content) {
        LocalReportEvidenceStorage.validateSafeKey(storageKey);
        try {
            ensureBucket();
            client.putObject(PutObjectArgs.builder()
                    .bucket(bucket)
                    .object(storageKey)
                    .stream(new ByteArrayInputStream(content), content.length, -1)
                    .contentType("application/octet-stream")
                    .build());
        } catch (Exception e) {
            bucketReady = false;
            throw new GovernanceFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE", "Không thể lưu tệp bằng chứng lúc này. Vui lòng thử lại.");
        }
    }

    @Override
    public Resource loadAsResource(String storageKey) {
        LocalReportEvidenceStorage.validateSafeKey(storageKey);
        try (var stream = client.getObject(GetObjectArgs.builder().bucket(bucket).object(storageKey).build())) {
            byte[] bytes = stream.readAllBytes();
            return new ByteArrayResource(bytes);
        } catch (ErrorResponseException e) {
            if (e.errorResponse() != null && java.util.Set.of("NoSuchKey", "NoSuchBucket").contains(e.errorResponse().code())) {
                throw new GovernanceFailure(404, "EVIDENCE_NOT_FOUND", "Không tìm thấy tệp bằng chứng.");
            }
            throw new GovernanceFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE", "Không thể đọc tệp bằng chứng lúc này. Vui lòng thử lại.");
        } catch (Exception e) {
            throw new GovernanceFailure(503, "EVIDENCE_STORAGE_UNAVAILABLE", "Không thể đọc tệp bằng chứng lúc này. Vui lòng thử lại.");
        }
    }

    @Override
    public void delete(String storageKey) {
        LocalReportEvidenceStorage.validateSafeKey(storageKey);
        try {
            client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(storageKey).build());
        } catch (ErrorResponseException e) {
            if (e.errorResponse() == null || !"NoSuchBucket".equals(e.errorResponse().code())) {
                throw new IllegalStateException("Cannot delete report evidence", e);
            }
        } catch (Exception e) {
            throw new IllegalStateException("Cannot delete report evidence", e);
        }
    }

    private void ensureBucket() throws Exception {
        if (!bucketReady) {
            synchronized (this) {
                if (!bucketReady) {
                    if (!client.bucketExists(BucketExistsArgs.builder().bucket(bucket).build())) {
                        try {
                            client.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
                        } catch (ErrorResponseException e) {
                            if (e.errorResponse() == null || !"BucketAlreadyOwnedByYou".equals(e.errorResponse().code())) {
                                throw e;
                            }
                        }
                    }
                    bucketReady = true;
                }
            }
        }
    }
}
