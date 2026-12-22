import type { Pool, PoolClient } from "pg";
import { HttpError } from "../errors";
import type { LatLng } from "../maps/provider";
import { withTransaction } from "./database";

export type Trip = {
    id: string;
    status: "proposed" | "confirmed" | "replaced";
    replacesTripId: string | null;
    originLabel: string;
    deadline: Date | null;
    distanceM: number;
    durationS: number;
    createdAt: Date;
    stops: { id: string; name: string; address: string | null; location: LatLng; minutes: number }[];
};

export type NewTrip = Pick<Trip, "originLabel" | "distanceM" | "durationS" | "stops"> & { deadline: Date | string | null };

const SELECT_TRIPS = `
    SELECT t.id, t.status, t.replaces_trip_id AS "replacesTripId", t.origin_label AS "originLabel", t.deadline,
           t.distance_m AS "distanceM", t.duration_s AS "durationS", t.created_at AS "createdAt",
           -- All of a trip's stops as one JSON array, in route order.
           json_agg(json_build_object(
               'id', s.provider_place_id, 'name', s.name, 'address', s.address,
               'location', json_build_object('lat', s.lat, 'lng', s.lng), 'minutes', s.dwell_min
           ) ORDER BY s.position) AS stops
    FROM trips t
    JOIN trip_stops s ON s.trip_id = t.id`;

function tripNotFound() {
    return new HttpError(404, "NOT_FOUND", "Trip not found");
}

export async function getTrip(db: Pool | PoolClient, userId: string, tripId: string | null) {
    const result = await db.query<Trip>(`${SELECT_TRIPS} WHERE t.user_id = $1 AND t.id = $2 GROUP BY t.id`, [userId, tripId]);
    if (result.rows.length === 0) throw tripNotFound();
    return result.rows[0];
}

export async function listTrips(pool: Pool, userId: string) {
    const result = await pool.query<Trip>(
        `${SELECT_TRIPS} WHERE t.user_id = $1 AND t.status <> 'proposed' GROUP BY t.id ORDER BY t.created_at DESC LIMIT 100`,
        [userId],
    );
    return result.rows;
}

export async function deleteTrip(pool: Pool, userId: string, tripId: string) {
    const result = await pool.query("DELETE FROM trips WHERE user_id = $1 AND id = $2", [userId, tripId]);
    if (result.rowCount === 0) throw tripNotFound();
}

export async function deleteAllTrips(pool: Pool, userId: string) {
    await pool.query("DELETE FROM trips WHERE user_id = $1", [userId]);
}

export async function createTrip(
    client: PoolClient,
    userId: string,
    trip: NewTrip,
    status: "proposed" | "confirmed",
    replacesTripId: string | null = null,
) {
    const keepFor = status === "proposed" ? "24 hours" : "30 days";
    const inserted = await client.query(
        `INSERT INTO trips (user_id, status, replaces_trip_id, origin_label, deadline, distance_m, duration_s, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + $8::interval)
         RETURNING id`,
        [userId, status, replacesTripId, trip.originLabel, trip.deadline, trip.distanceM, trip.durationS, keepFor],
    );
    const tripId = inserted.rows[0].id;

    for (const [position, stop] of trip.stops.entries()) {
        await client.query(
            `INSERT INTO trip_stops (trip_id, position, provider_place_id, name, address, lat, lng, dwell_min)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [tripId, position, stop.id, stop.name, stop.address, stop.location.lat, stop.location.lng, stop.minutes],
        );
    }
    return getTrip(client, userId, tripId);
}

export async function confirmTrip(client: PoolClient, userId: string, tripId: string) {
    const { replacesTripId } = await getTrip(client, userId, tripId);
    const confirmed = await client.query(
        `UPDATE trips SET status = 'confirmed', expires_at = now() + interval '30 days'
         WHERE user_id = $1 AND id = $2 AND status = 'proposed' AND expires_at > now()`,
        [userId, tripId],
    );
    if (confirmed.rowCount === 0) {
        throw new HttpError(409, "TRIP_NOT_PROPOSED", "This plan can't be confirmed anymore. Ask for a new one.");
    }

    if (replacesTripId) {
        const replaced = await client.query(
            "UPDATE trips SET status = 'replaced' WHERE user_id = $1 AND id = $2 AND status = 'confirmed'",
            [userId, replacesTripId],
        );
        if (replaced.rowCount === 0) {
            throw new HttpError(409, "TRIP_CHANGED", "The trip this plan updates has changed since. Ask for a new plan.");
        }
    }
    return getTrip(client, userId, tripId);
}

export async function changeTripOnce(pool: Pool, userId: string, key: string, change: (client: PoolClient) => Promise<Trip>) {
    return withTransaction(pool, async (client) => {
        const claimed = await client.query(
            "INSERT INTO idempotency_keys (user_id, key) VALUES ($1, $2) ON CONFLICT (user_id, key) DO NOTHING",
            [userId, key],
        );
        const isRetry = claimed.rowCount === 0;
        if (isRetry) {
            const earlier = await client.query("SELECT trip_id FROM idempotency_keys WHERE user_id = $1 AND key = $2", [userId, key]);
            return getTrip(client, userId, earlier.rows[0].trip_id);
        }

        const trip = await change(client);
        await client.query("UPDATE idempotency_keys SET trip_id = $3 WHERE user_id = $1 AND key = $2", [userId, key, trip.id]);
        return trip;
    });
}
