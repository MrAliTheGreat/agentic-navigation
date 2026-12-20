-- proposed: waiting for the user to confirm. replaced: a confirmed trip that a mid-trip change superseded.
CREATE TABLE trips (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('proposed', 'confirmed', 'replaced')),
    -- SET NULL, not CASCADE: deleting an old trip from history must not delete the trip that replaced it.
    replaces_trip_id uuid REFERENCES trips (id) ON DELETE SET NULL,
    -- Only a label such as "Current location", never the user's coordinates.
    origin_label text NOT NULL,
    deadline timestamptz,
    distance_m integer NOT NULL CHECK (distance_m >= 0),
    duration_s integer NOT NULL CHECK (duration_s >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

-- Postgres doesn't index foreign keys automatically, and every trips query filters by user_id.
CREATE INDEX trips_user_id_idx ON trips (user_id);

-- The coordinates here belong to places, never to the user. The stop with the highest position is the destination.
CREATE TABLE trip_stops (
    trip_id uuid NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
    position smallint NOT NULL CHECK (position >= 0),
    category text,
    provider_place_id text NOT NULL,
    name text NOT NULL,
    address text,
    lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
    dwell_min integer NOT NULL DEFAULT 0 CHECK (dwell_min >= 0),
    PRIMARY KEY (trip_id, position)
);
