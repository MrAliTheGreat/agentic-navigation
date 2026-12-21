import type { Pool, PoolClient } from "pg";
import { withTransaction } from "./pool";

export type TripStop = {
    category: string | null;
    providerPlaceId: string;
    name: string;
    address: string | null;
    lat: number;
    lng: number;
    dwellMin: number;
};

export type NewTrip = {
    originLabel: string;
    deadline: string | null;
    distanceM: number;
    durationS: number;
    // In route order. The last stop is the destination.
    stops: TripStop[];
};

type TripStatus = "proposed" | "confirmed" | "replaced";

// Every query takes the user's id, so one user can never read or change another's trips.
const SELECT_TRIPS = `
    SELECT t.id, t.status, t.replaces_trip_id AS "replacesTripId", t.origin_label AS "originLabel", t.deadline,
           t.distance_m AS "distanceM", t.duration_s AS "durationS", t.created_at AS "createdAt",
           -- All of a trip's stops as one JSON array, in route order.
           COALESCE(
               json_agg(json_build_object(
                   'position', s.position, 'category', s.category, 'providerPlaceId', s.provider_place_id,
                   'name', s.name, 'address', s.address, 'lat', s.lat, 'lng', s.lng, 'dwellMin', s.dwell_min
               ) ORDER BY s.position) FILTER (WHERE s.trip_id IS NOT NULL),
               '[]'
           ) AS stops
    FROM trips t
    LEFT JOIN trip_stops s ON s.trip_id = t.id`;

export async function getTrip(db: Pool | PoolClient, userId: string, tripId: string) {
    const result = await db.query(`${SELECT_TRIPS} WHERE t.user_id = $1 AND t.id = $2 GROUP BY t.id`, [userId, tripId]);
    return result.rows[0] ?? null;
}

// History: confirmed and replaced trips, newest first. Proposals are left out until the user confirms them.
export async function listTrips(pool: Pool, userId: string) {
    const result = await pool.query(
        `${SELECT_TRIPS} WHERE t.user_id = $1 AND t.status <> 'proposed' GROUP BY t.id ORDER BY t.created_at DESC LIMIT 100`,
        [userId],
    );
    return result.rows;
}

// replacesTripId is set on a mid-trip change: the trip this one takes over from once the user confirms it.
export async function createTrip(
    client: PoolClient,
    userId: string,
    trip: NewTrip,
    status: TripStatus,
    replacesTripId: string | null = null,
) {
    // An unconfirmed proposal is kept for a day; a trip in history for 30 days.
    const keepFor = status === "proposed" ? "24 hours" : "30 days";

    const inserted = await client.query(
        `INSERT INTO trips (user_id, status, replaces_trip_id, origin_label, deadline, distance_m, duration_s, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + $8::interval)
         RETURNING id`,
        [userId, status, replacesTripId, trip.originLabel, trip.deadline, trip.distanceM, trip.durationS, keepFor],
    );
    const tripId = inserted.rows[0].id as string;

    for (const [position, stop] of trip.stops.entries()) {
        await client.query(
            `INSERT INTO trip_stops (trip_id, position, category, provider_place_id, name, address, lat, lng, dwell_min)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [tripId, position, stop.category, stop.providerPlaceId, stop.name, stop.address, stop.lat, stop.lng, stop.dwellMin],
        );
    }
    return tripId;
}

export async function confirmTrip(client: PoolClient, userId: string, tripId: string) {
    const confirmed = await client.query(
        `UPDATE trips SET status = 'confirmed', expires_at = now() + interval '30 days'
         WHERE user_id = $1 AND id = $2 AND status = 'proposed' AND expires_at > now()
         RETURNING replaces_trip_id AS "replacesTripId"`,
        [userId, tripId],
    );
    if (confirmed.rowCount === 0) {
        return (await getTrip(client, userId, tripId)) ? "not_proposed" : "not_found";
    }

    const { replacesTripId } = confirmed.rows[0];
    if (replacesTripId) {
        const replaced = await client.query(
            "UPDATE trips SET status = 'replaced' WHERE user_id = $1 AND id = $2 AND status = 'confirmed'",
            [userId, replacesTripId],
        );
        if (replaced.rowCount === 0) return "original_changed";
    }
    return "confirmed";
}

export async function deleteTrip(pool: Pool, userId: string, tripId: string) {
    const result = await pool.query("DELETE FROM trips WHERE user_id = $1 AND id = $2", [userId, tripId]);
    return result.rowCount === 1;
}

export async function deleteAllTrips(pool: Pool, userId: string) {
    await pool.query("DELETE FROM trips WHERE user_id = $1", [userId]);
}

type OnceRequest = { key: string; requestHash: Buffer; successStatus: number };

export async function changeTripOnce(
    pool: Pool,
    userId: string,
    { key, requestHash, successStatus }: OnceRequest,
    change: (client: PoolClient) => Promise<string>,
) {
    return withTransaction(pool, async (client) => {
        const claim = await client.query(
            `INSERT INTO idempotency_keys (user_id, key, request_hash, response_status, response_body)
             VALUES ($1, $2, $3, $4, '{}')
             ON CONFLICT (user_id, key) DO NOTHING`,
            [userId, key, requestHash, successStatus],
        );
        if (claim.rowCount === 1) {
            const tripId = await change(client);
            await client.query("UPDATE idempotency_keys SET response_body = $3 WHERE user_id = $1 AND key = $2", [userId, key, { tripId }]);
        }

        const result = await client.query(
            `SELECT request_hash AS "requestHash", response_status AS status, response_body->>'tripId' AS "tripId"
             FROM idempotency_keys WHERE user_id = $1 AND key = $2`,
            [userId, key],
        );
        const stored = result.rows[0];
        if (!requestHash.equals(stored.requestHash)) return "key_reused";
        return { status: stored.status as number, trip: await getTrip(client, userId, stored.tripId) };
    });
}
