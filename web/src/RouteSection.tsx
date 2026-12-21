import { useEffect, useState } from "react";
import type { Place, Route } from "../../server/src/maps/provider";
import { api } from "./api";
import type { Origin } from "./StartingPoint";

export type PlannedRoute = {
    origin: Origin;
    stops: Place[];
    route: Route;
    simulated: boolean;
    arrival: Date;
    saveKey: string;
};

type Props = {
    origin: Origin | null;
    stops: Place[];
    planned: PlannedRoute | null;
    onPlan: (planned: PlannedRoute) => void;
    onSaved: () => void;
};

export function distanceText(meters: number) {
    return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

export function durationText(seconds: number) {
    const minutes = Math.max(1, Math.round(seconds / 60));
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function RouteSection({ origin, stops, planned, onPlan, onSaved }: Props) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [savedKey, setSavedKey] = useState<string | null>(null);

    useEffect(() => setError(null), [origin, stops]);

    async function run(action: () => Promise<void>) {
        setBusy(true);
        setError(null);
        try {
            await action();
        } catch (err) {
            setError((err as Error).message);
        }
        setBusy(false);
    }

    if (stops.length === 0) return null;
    if (!origin) return <p className="note">Set a starting point to get a route.</p>;

    async function getRoute(from: Origin) {
        const { route, simulated } = await api<{ route: Route; simulated: boolean }>("POST", "/routes", {
            origin: from.location,
            destination: stops[stops.length - 1].location,
            intermediates: stops.slice(0, -1).map((stop) => stop.location),
        });
        const arrival = new Date(Date.now() + route.durationS * 1000);
        onPlan({ origin: from, stops, route, simulated, arrival, saveKey: crypto.randomUUID() });
    }

    async function save({ origin, stops, route, saveKey }: PlannedRoute) {
        const trip = {
            originLabel: origin.label,
            distanceM: route.distanceM,
            durationS: route.durationS,
            stops: stops.map((stop) => ({ providerPlaceId: stop.id, name: stop.name, address: stop.address, ...stop.location })),
        };
        await api("POST", "/trips", trip, { "Idempotency-Key": saveKey });
        setSavedKey(saveKey);
        onSaved();
    }

    return (
        <section>
            <h2>Route</h2>
            {planned ? (
                <>
                    <p className="route-summary">
                        <strong>{durationText(planned.route.durationS)}</strong> · {distanceText(planned.route.distanceM)}
                    </p>
                    <p>
                        Arrive around {planned.arrival.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} if you leave now.
                    </p>
                    <p className="note">Driving time only, without live traffic or time spent at stops.</p>
                    {planned.simulated && <p className="note">Simulated route: straight lines, not real roads.</p>}
                    {savedKey === planned.saveKey ? (
                        <p>Trip saved.</p>
                    ) : (
                        <button type="button" disabled={busy} onClick={() => run(() => save(planned))}>
                            {busy ? "Saving…" : "Save trip"}
                        </button>
                    )}
                </>
            ) : (
                <button type="button" disabled={busy} onClick={() => run(() => getRoute(origin))}>
                    {busy ? "Finding a route…" : "Get route"}
                </button>
            )}
            {error && <p className="error">{error}</p>}
        </section>
    );
}
