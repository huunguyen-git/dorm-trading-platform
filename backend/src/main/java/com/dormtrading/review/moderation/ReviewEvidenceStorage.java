package com.dormtrading.review.moderation;

import org.springframework.core.io.Resource;

/**
 * Private storage for complaint evidence images (P3-05 / NFR-01), separate from buyer
 * review evidence and public media. Downloads are served through the moderation API.
 */
public interface ReviewEvidenceStorage {

    void store(String storageKey, byte[] content);

    Resource loadAsResource(String storageKey);

    void deleteQuietly(String storageKey);
}
