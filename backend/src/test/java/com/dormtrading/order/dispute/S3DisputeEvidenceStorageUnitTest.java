package com.dormtrading.order.dispute;

import com.dormtrading.iam.auth.AuthFailure;
import io.minio.BucketExistsArgs;
import io.minio.GetObjectArgs;
import io.minio.GetObjectResponse;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import io.minio.errors.ErrorResponseException;
import io.minio.messages.ErrorResponse;
import java.io.ByteArrayInputStream;
import java.util.UUID;
import okhttp3.Headers;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.Resource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("Kiểm thử đơn vị S3DisputeEvidenceStorage (NFR-01, khóa hợp lệ, cạnh tranh bucket, 404 & 503)")
class S3DisputeEvidenceStorageUnitTest {

    private static final String BUCKET = "dispute-evidence";
    private static final String VALID_KEY = "supplementary/" + UUID.randomUUID() + "/" + UUID.randomUUID() + ".png";

    private static ErrorResponseException minioError(String code) {
        ErrorResponse response = mock(ErrorResponse.class);
        when(response.code()).thenReturn(code);
        return new ErrorResponseException(response, null, null);
    }

    @Test
    void rejectsUnsafeStorageKeysBeforeCallingMinio() {
        MinioClient client = mock(MinioClient.class);
        S3DisputeEvidenceStorage storage = new S3DisputeEvidenceStorage(client, BUCKET, 5L * 1024 * 1024);

        assertThatThrownBy(() -> storage.store("../escape.jpg", new byte[]{1, 2}, "image/jpeg"))
                .isInstanceOf(AuthFailure.class)
                .extracting("status", "code")
                .containsExactly(400, "INVALID_STORAGE_KEY");

        assertThatThrownBy(() -> storage.loadAsResource("bad-key.svg"))
                .isInstanceOf(AuthFailure.class)
                .extracting("status", "code")
                .containsExactly(400, "INVALID_STORAGE_KEY");
    }

    @Test
    void storeAutoCreatesBucketOnceHandlesAlreadyOwnedRaceAndMapsIoFailureTo503() throws Exception {
        MinioClient client = mock(MinioClient.class);
        when(client.bucketExists(any(BucketExistsArgs.class))).thenReturn(false);
        doThrow(minioError("BucketAlreadyOwnedByYou"))
                .when(client).makeBucket(any(MakeBucketArgs.class));

        S3DisputeEvidenceStorage storage = new S3DisputeEvidenceStorage(client, BUCKET, 5L * 1024 * 1024);
        byte[] content = new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};

        storage.store(VALID_KEY, content, "image/png");
        storage.store("supplementary/" + UUID.randomUUID() + "/" + UUID.randomUUID() + ".jpg", content, "image/jpeg");

        verify(client, times(1)).bucketExists(any(BucketExistsArgs.class));
        verify(client, times(1)).makeBucket(any(MakeBucketArgs.class));
        verify(client, times(2)).putObject(any(PutObjectArgs.class));

        doThrow(new RuntimeException("MinIO down"))
                .when(client).putObject(any(PutObjectArgs.class));
        assertThatThrownBy(() -> storage.store(VALID_KEY, content, "image/png"))
                .isInstanceOf(AuthFailure.class)
                .extracting("status", "code")
                .containsExactly(503, "DISPUTE_UNAVAILABLE");
    }

    @Test
    void loadAsResourceReturnsBytesMapsNoSuchKeyTo404AndMapsOtherErrorsTo503() throws Exception {
        MinioClient client = mock(MinioClient.class);
        byte[] payload = new byte[]{1, 2, 3, 4};
        GetObjectResponse okStream = new GetObjectResponse(
                Headers.of("Content-Type", "image/png"),
                BUCKET,
                "us-east-1",
                VALID_KEY,
                new ByteArrayInputStream(payload)
        );
        when(client.getObject(any(GetObjectArgs.class)))
                .thenReturn(okStream)
                .thenThrow(minioError("NoSuchKey"))
                .thenThrow(minioError("NoSuchBucket"))
                .thenThrow(minioError("AccessDenied"));

        S3DisputeEvidenceStorage storage = new S3DisputeEvidenceStorage(client, BUCKET, 5L * 1024 * 1024);

        Resource res = storage.loadAsResource(VALID_KEY);
        assertThat(res.contentLength()).isEqualTo(payload.length);
        assertThat(res.getContentAsByteArray()).isEqualTo(payload);

        assertThatThrownBy(() -> storage.loadAsResource(VALID_KEY))
                .isInstanceOf(AuthFailure.class)
                .extracting("status", "code")
                .containsExactly(404, "EVIDENCE_NOT_FOUND");

        assertThatThrownBy(() -> storage.loadAsResource(VALID_KEY))
                .isInstanceOf(AuthFailure.class)
                .extracting("status", "code")
                .containsExactly(404, "EVIDENCE_NOT_FOUND");

        assertThatThrownBy(() -> storage.loadAsResource(VALID_KEY))
                .isInstanceOf(AuthFailure.class)
                .extracting("status", "code")
                .containsExactly(503, "DISPUTE_UNAVAILABLE");
    }

    @Test
    void loadAsResourceRejectsOversizedStreamWith503() throws Exception {
        MinioClient client = mock(MinioClient.class);
        GetObjectResponse largeStream = new GetObjectResponse(
                Headers.of("Content-Type", "image/png"),
                BUCKET,
                "us-east-1",
                VALID_KEY,
                new ByteArrayInputStream(new byte[128])
        );
        when(client.getObject(any(GetObjectArgs.class))).thenReturn(largeStream);

        S3DisputeEvidenceStorage storage = new S3DisputeEvidenceStorage(client, BUCKET, 64L);
        assertThatThrownBy(() -> storage.loadAsResource(VALID_KEY))
                .isInstanceOf(AuthFailure.class)
                .extracting("status", "code")
                .containsExactly(503, "DISPUTE_UNAVAILABLE");
    }

    @Test
    void deleteQuietlySwallowsErrorsWithoutPropagating() throws Exception {
        MinioClient client = mock(MinioClient.class);
        doThrow(new RuntimeException("S3 transient outage"))
                .when(client).removeObject(any(RemoveObjectArgs.class));

        S3DisputeEvidenceStorage storage = new S3DisputeEvidenceStorage(client, BUCKET, 5L * 1024 * 1024);
        assertThatCode(() -> storage.deleteQuietly(VALID_KEY)).doesNotThrowAnyException();
        assertThatCode(() -> storage.deleteQuietly("../bad-key")).doesNotThrowAnyException();
        verify(client, times(1)).removeObject(any(RemoveObjectArgs.class));
    }
}
