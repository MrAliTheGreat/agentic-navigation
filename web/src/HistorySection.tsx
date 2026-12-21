import { useEffect, useState } from "react";
import { api } from "./api";
import { distanceText, durationText } from "./RouteSection";

type SavedTrip = {
    id: string;
    createdAt: string;
    distanceM: number;
    durationS: number;
    stops: { name: string }[];
};

export function HistorySection({ savedCount }: { savedCount: number }) {
    const [trips, setTrips] = useState<SavedTrip[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    async function load() {
        try {
            setTrips((await api<{ trips: SavedTrip[] }>("GET", "/trips")).trips);
        } catch (err) {
            setError((err as Error).message);
        }
    }

    useEffect(() => {
        load();
    }, [savedCount]);

    async function remove(path: string) {
        setBusy(true);
        setError(null);
        try {
            await api("DELETE", path);
        } catch (err) {
            setError((err as Error).message);
        }
        await load();
        setBusy(false);
    }

    function removeAll() {
        if (window.confirm("Delete all your saved trips? This can't be undone.")) remove("/trips");
    }

    return (
        <section>
            <h2>History</h2>
            {trips.length === 0 && !error && <p className="note">No saved trips yet.</p>}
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
                                onClick={() => remove(`/trips/${trip.id}`)}
                            >
                                Delete
                            </button>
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
