package com.dormtrading.order.dispute;

import com.dormtrading.iam.auth.AuthFailure;
import io.minio.BucketExistsArgs;
import io.minio.GetObjectArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import io.minio.errors.ErrorResponseException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

/**
 * MinIO / S3 object storage backend for private dispute supplementary evidence ({@code storage.backend=s3}).
 */
@Component
@ConditionalOnProperty(name = "storage.backend", havingValue = "s3")
public class S3DisputeEvidenceStorage implements DisputeEvidenceStorage {

    private static final Logger log = LoggerFactory.getLogger(S3DisputeEvidenceStorage.class);
    private static final long DEFAULT_MAX_EVIDENCE_SIZE_BYTES = 5L * 1024 * 1024;
    private static final String STORAGE_UNAVAILABLE_MESSAGE =
            "Không thể truy cập kho tệp bằng chứng lúc này. Vui lòng thử lại.";

    private final MinioClient client;
    private final String bucket;
    private final long maxEvidenceSizeBytes;
    private volatile boolean bucketReady;

    @Autowired
    public S3DisputeEvidenceStorage(
            @Value("${storage.s3.endpoint}") String endpoint,
            @Value("${storage.s3.access-key}") String accessKey,
            @Value("${storage.s3.secret-key}") String secretKey,
            @Value("${storage.s3.region:us-east-1}") String region,
            @Value("${storage.s3.buckets.dispute-evidence:dispute-evidence}") String bucket,
            @Value("${app.media.max-file-size-bytes:5242880}") long maxEvidenceSizeBytes
    ) {
        MinioClient.Builder builder = MinioClient.builder()
                .endpoint(endpoint)
                .credentials(accessKey, secretKey);
        if (region != null && !region.isBlank()) {
            builder.region(region.strip());
        }
        this.client = builder.build();
        this.bucket = bucket;
        this.maxEvidenceSizeBytes = maxEvidenceSizeBytes > 0
                ? maxEvidenceSizeBytes
                : DEFAULT_MAX_EVIDENCE_SIZE_BYTES;
    }

    S3DisputeEvidenceStorage(MinioClient client, String bucket, long maxEvidenceSizeBytes) {
        this.client = client;
        this.bucket = bucket;
        this.maxEvidenceSizeBytes = maxEvidenceSizeBytes > 0
                ? maxEvidenceSizeBytes
                : DEFAULT_MAX_EVIDENCE_SIZE_BYTES;
    }

    @Override
    public void store(String storageKey, byte[] content, String contentType) {
        String validKey = DisputeEvidenceKeys.validate(storageKey);
        String resolvedType = (contentType != null && !contentType.isBlank())
                ? contentType
                : DisputeEvidenceKeys.inferContentType(validKey);
        try {
            ensureBucketReady();
            client.putObject(PutObjectArgs.builder()
                    .bucket(bucket)
                    .object(validKey)
                    .stream(new ByteArrayInputStream(content), content.length, -1)
                    .contentType(resolvedType)
                    .build());
        } catch (AuthFailure e) {
            throw e;
        } catch (Exception e) {
            bucketReady = false;
            log.error("Failed to store dispute evidence object bucket={} key={} cause={}",
                    bucket, validKey, e.getClass().getSimpleName());
            throw new AuthFailure(503, "DISPUTE_UNAVAILABLE", STORAGE_UNAVAILABLE_MESSAGE);
        }
    }

    @Override
    public Resource loadAsResource(String storageKey) {
        String validKey = DisputeEvidenceKeys.validate(storageKey);
        try (InputStream stream = client.getObject(GetObjectArgs.builder().bucket(bucket).object(validKey).build())) {
            byte[] bytes = readBounded(stream, maxEvidenceSizeBytes);
            return new ByteArrayResource(bytes);
        } catch (AuthFailure e) {
            throw e;
        } catch (ErrorResponseException e) {
            String errorCode = e.errorResponse() != null ? e.errorResponse().code() : null;
            if ("NoSuchKey".equals(errorCode) || "NoSuchBucket".equals(errorCode)) {
                throw new AuthFailure(404, "EVIDENCE_NOT_FOUND", "Không tìm thấy tệp bằng chứng.");
            }
            log.error("S3 error reading dispute evidence bucket={} key={} errorCode={}", bucket, validKey, errorCode);
            throw new AuthFailure(503, "DISPUTE_UNAVAILABLE", STORAGE_UNAVAILABLE_MESSAGE);
        } catch (Exception e) {
            log.error("Failed to read dispute evidence bucket={} key={} cause={}",
                    bucket, validKey, e.getClass().getSimpleName());
            throw new AuthFailure(503, "DISPUTE_UNAVAILABLE", STORAGE_UNAVAILABLE_MESSAGE);
        }
    }

    @Override
    public void deleteQuietly(String storageKey) {
        try {
            String validKey = DisputeEvidenceKeys.validate(storageKey);
            client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(validKey).build());
        } catch (Exception e) {
            log.warn("Failed to clean up S3 dispute evidence object bucket={} key={}: {}", bucket, storageKey, e.getMessage());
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
                    String errorCode = e.errorResponse() != null ? e.errorResponse().code() : null;
                    if (!"BucketAlreadyOwnedByYou".equals(errorCode) && !"BucketAlreadyExists".equals(errorCode)) {
                        throw e;
                    }
                }
            }
            bucketReady = true;
        }
    }

    private static byte[] readBounded(InputStream stream, long maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        long total = 0;
        int read;
        while ((read = stream.read(buffer)) != -1) {
            total += read;
            if (total > maxBytes) {
                throw new AuthFailure(503, "DISPUTE_UNAVAILABLE", STORAGE_UNAVAILABLE_MESSAGE);
            }
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }
}
