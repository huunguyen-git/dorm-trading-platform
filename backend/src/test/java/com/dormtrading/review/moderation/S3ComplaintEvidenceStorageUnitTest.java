package com.dormtrading.review.moderation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.minio.GetObjectArgs;
import io.minio.GetObjectResponse;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.errors.ErrorResponseException;
import io.minio.messages.ErrorResponse;
import java.io.ByteArrayInputStream;
import okhttp3.Headers;
import org.junit.jupiter.api.Test;

class S3ComplaintEvidenceStorageUnitTest {

    private static final String BUCKET = "private-complaint-evidence";
    private static final String KEY = "2026/12/proof.png";
    private static final byte[] PAYLOAD = {1, 2, 3, 4};

    private final MinioClient client = mock(MinioClient.class);
    private final S3ComplaintEvidenceStorage storage = new S3ComplaintEvidenceStorage(client, BUCKET, PAYLOAD.length);

    @Test
    void storesInComplaintBucketWhenAnotherInstanceCreatesItFirst() throws Exception {
        doThrow(minioError("BucketAlreadyOwnedByYou"))
                .when(client).makeBucket(argThat(args -> BUCKET.equals(args.bucket())));

        storage.store(KEY, PAYLOAD);

        verify(client).putObject(argThat(args -> BUCKET.equals(args.bucket()) && KEY.equals(args.object())));
    }

    @Test
    void reportsBucketNameConflictAsStorageUnavailable() throws Exception {
        doThrow(minioError("BucketAlreadyExists")).when(client).makeBucket(any(MakeBucketArgs.class));

        assertThatThrownBy(() -> storage.store(KEY, PAYLOAD))
                .isInstanceOf(ReviewModerationFailure.class)
                .extracting("status", "code")
                .containsExactly(503, "EVIDENCE_STORAGE_UNAVAILABLE");
    }

    @Test
    void loadsEvidenceAtSizeLimitButRejectsOversizedObjects() throws Exception {
        when(client.getObject(argThat(args -> BUCKET.equals(args.bucket()) && KEY.equals(args.object()))))
                .thenReturn(objectResponse(PAYLOAD), objectResponse(new byte[PAYLOAD.length + 1]));

        assertThat(storage.loadAsResource(KEY).getContentAsByteArray()).isEqualTo(PAYLOAD);
        assertThatThrownBy(() -> storage.loadAsResource(KEY))
                .isInstanceOf(ReviewModerationFailure.class)
                .extracting("status", "code")
                .containsExactly(503, "EVIDENCE_STORAGE_UNAVAILABLE");
    }

    @Test
    void distinguishesMissingEvidenceFromStorageFailures() throws Exception {
        var missingKey = minioError("NoSuchKey");
        var missingBucket = minioError("NoSuchBucket");
        var forbidden = minioError("AccessDenied");
        when(client.getObject(any(GetObjectArgs.class))).thenThrow(missingKey, missingBucket, forbidden);

        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> storage.loadAsResource(KEY))
                    .isInstanceOf(ReviewModerationFailure.class)
                    .extracting("status", "code")
                    .containsExactly(404, "EVIDENCE_NOT_FOUND");
        }
        assertThatThrownBy(() -> storage.loadAsResource(KEY))
                .isInstanceOf(ReviewModerationFailure.class)
                .extracting("status", "code")
                .containsExactly(503, "EVIDENCE_STORAGE_UNAVAILABLE");
    }

    private static ErrorResponseException minioError(String code) {
        ErrorResponse response = mock(ErrorResponse.class);
        when(response.code()).thenReturn(code);
        return new ErrorResponseException(response, null, null);
    }

    private static GetObjectResponse objectResponse(byte[] payload) {
        return new GetObjectResponse(Headers.of("Content-Type", "application/octet-stream"),
                BUCKET, "us-east-1", KEY, new ByteArrayInputStream(payload));
    }
}
