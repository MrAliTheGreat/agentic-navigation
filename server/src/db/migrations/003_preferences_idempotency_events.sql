-- Preferences (capability D) are a design note only.
CREATE TABLE preferences (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);

-- One row per Idempotency-Key a user sends. A retry with the same key gets the stored response instead of redoing the work.
-- request_hash is a SHA-256 of the request, so reusing a key for a different request can be refused.
CREATE TABLE idempotency_keys (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key text NOT NULL,
    request_hash bytea NOT NULL,
    response_status smallint NOT NULL,
    response_body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);

-- One row per AI turn, from live use or an eval run.
-- No user_id on purpose: with personal data redacted, a trace can't be tied back to a person.
CREATE TABLE evaluation_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source text NOT NULL CHECK (source IN ('live', 'eval')),
    conversation_id uuid NOT NULL,
    prompt_version text NOT NULL,
    model text NOT NULL,
    tool_calls jsonb NOT NULL DEFAULT '[]',
    latency_ms integer NOT NULL CHECK (latency_ms >= 0),
    tokens_in integer NOT NULL DEFAULT 0 CHECK (tokens_in >= 0),
    tokens_out integer NOT NULL DEFAULT 0 CHECK (tokens_out >= 0),
    cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
    outcome text NOT NULL CHECK (outcome IN ('clarify', 'proposal', 'fallback')),
    redacted_payload jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
