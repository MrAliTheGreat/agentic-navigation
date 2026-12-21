ALTER TABLE idempotency_keys
    DROP COLUMN request_hash,
    DROP COLUMN response_status,
    DROP COLUMN response_body,
    ADD COLUMN trip_id uuid REFERENCES trips (id) ON DELETE SET NULL;

ALTER TABLE trip_stops DROP COLUMN category;
