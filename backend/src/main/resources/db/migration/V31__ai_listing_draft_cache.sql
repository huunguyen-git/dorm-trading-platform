-- ==============================================================================
-- Flyway Migration V31: Bộ nhớ đệm & siêu dữ liệu bản nháp AI từ ảnh (AI-01)
-- Phạm vi: Lưu đệm theo (owner_id, cache_key) để tôn trọng NFR-01 (không chia sẻ
-- chéo người dùng), tiết kiệm chi phí suy luận và theo dõi độ trễ/model phục vụ.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS ai_listing_draft_cache (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES thanh_viens(user_id) ON DELETE CASCADE,
    cache_key CHAR(64) NOT NULL,
    prompt_version VARCHAR(32) NOT NULL,
    model_used VARCHAR(120) NOT NULL,
    media_ids UUID[] NOT NULL,
    response_json JSONB NOT NULL,
    latency_ms INT NOT NULL CHECK (latency_ms >= 0),
    input_tokens INT,
    output_tokens INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_ai_listing_draft_owner_key UNIQUE (owner_id, cache_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_listing_draft_owner_created
    ON ai_listing_draft_cache(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_listing_draft_expires
    ON ai_listing_draft_cache(expires_at);
