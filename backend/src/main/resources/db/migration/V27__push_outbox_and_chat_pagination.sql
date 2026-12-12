CREATE TABLE push_outbox (
    event_id UUID NOT NULL,
    session_id UUID NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    route JSONB NOT NULL,
    state TEXT NOT NULL DEFAULT 'SEND' CHECK (state IN ('SEND', 'RECEIPT', 'DELIVERED', 'FAILED', 'CANCELLED')),
    send_attempts INTEGER NOT NULL DEFAULT 0,
    ticket_id TEXT,
    ticket_device_id UUID,
    ticketed_at TIMESTAMPTZ,
    next_attempt_at TIMESTAMPTZ NOT NULL,
    lease_id UUID,
    lease_until TIMESTAMPTZ,
    last_error TEXT,
    finished_at TIMESTAMPTZ,
    PRIMARY KEY (event_id, session_id)
);

CREATE INDEX idx_push_outbox_ready ON push_outbox(next_attempt_at, event_id, session_id)
    WHERE state IN ('SEND', 'RECEIPT');
CREATE INDEX idx_push_outbox_finished ON push_outbox(finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX idx_push_outbox_session ON push_outbox(session_id);

CREATE INDEX idx_chat_buyer_cursor ON hoi_thoais(nguoi_mua_id, updated_at DESC, ma_hoi_thoai);
CREATE INDEX idx_chat_seller_cursor ON hoi_thoais(nguoi_ban_id, updated_at DESC, ma_hoi_thoai);
