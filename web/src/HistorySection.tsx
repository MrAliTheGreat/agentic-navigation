import { useEffect, useState } from "react";
import { type Trip, deleteAllTrips, deleteTrip, listTrips, useAction } from "./api";
import { distanceText, durationText } from "./format";

export function HistorySection({ savedCount }: { savedCount: number }) {
    const [trips, setTrips] = useState<Trip[]>([]);
    const { busy, error, run } = useAction();

    async function load() {
        const saved = await listTrips();
        setTrips(saved.trips);
    }

    useEffect(() => {
        run(load);
    }, [savedCount]);

    function remove(id: string) {
        run(() => deleteTrip(id).finally(load));
    }

    function removeAll() {
        if (window.confirm("Delete all your saved trips? This can't be undone.")) run(() => deleteAllTrips().finally(load));
    }

    return (
        <section>
            <h2>History</h2>
            {trips.length === 0 && !busy && !error && <p className="note">No saved trips yet.</p>}
            <ul className="history">
                {trips.map((trip) => {
                    const names = trip.stops.map((stop) => stop.name);
                    const destination = names[names.length - 1];
                    return (
                        <li key={trip.id}>
                            <strong>{destination}</strong>
                            <button
                                type="button"
                                className="link"
                                disabled={busy}
                                aria-label={`Delete trip to ${destination}`}
                                onClick={() => remove(trip.id)}
                            >
                                Delete
                            </button>
                            {trip.status === "replaced" && <span className="note">You changed this trip later.</span>}
                            {names.length > 1 && <span className="note">via {names.slice(0, -1).join(", ")}</span>}
                            <span className="note">
                                {new Date(trip.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })} ·{" "}
                                {durationText(trip.durationS)} · {distanceText(trip.distanceM)}
                            </span>
                        </li>
                    );
                })}
            </ul>
            {error && <p className="error">{error}</p>}
            {trips.length > 0 && (
                <>
                    <button type="button" className="link" disabled={busy} onClick={removeAll}>
                        Delete all trips
                    </button>
                    <p className="note">Trips are deleted automatically after 30 days.</p>
                </>
            )}
        </section>
    );
}
