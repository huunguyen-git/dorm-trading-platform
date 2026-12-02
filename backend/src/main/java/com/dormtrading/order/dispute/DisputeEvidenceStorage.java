package com.dormtrading.order.dispute;

import org.springframework.core.io.Resource;

/**
 * Isolated private storage abstraction for dispute supplementary evidence
 * (NFR-01: strictly separated from public listing media_files).
 * Handover photos are loaded separately via {@code HandoverProofStorage}.
 */
public interface DisputeEvidenceStorage {

    void store(String storageKey, byte[] content, String contentType);

    default void store(String storageKey, byte[] content) {
        store(storageKey, content, DisputeEvidenceKeys.inferContentType(storageKey));
    }

    Resource loadAsResource(String storageKey);

    void deleteQuietly(String storageKey);
}
