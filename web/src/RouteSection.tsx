import { useState } from "react";
import type { Place, Route } from "../../server/src/maps/provider";
import { api, useAction } from "./api";
import { distanceText, durationText, timeText } from "./format";
import type { Origin } from "./StartingPoint";

export type PlannedRoute = { origin: Origin; stops: Place[]; route: Route; simulated: boolean; arrival: Date; saveKey: string };

type Props = {
    origin: Origin | null;
    stops: Place[];
    planned: PlannedRoute | null;
    onPlan: (planned: PlannedRoute) => void;
    onSaved: () => void;
};

export function RouteSection({ origin, stops, planned, onPlan, onSaved }: Props) {
    const [savedKey, setSavedKey] = useState<string | null>(null);
    const { busy, error, run } = useAction();

    async function getRoute(origin: Origin) {
        const { route, simulated } = await api<{ route: Route; simulated: boolean }>("POST", "/routes", {
            origin: origin.location,
            stops: stops.map((stop) => stop.location),
        });
        const arrival = new Date(Date.now() + route.durationS * 1000);
        onPlan({ origin, stops, route, simulated, arrival, saveKey: crypto.randomUUID() });
    }

    async function save({ origin, stops, route, saveKey }: PlannedRoute) {
        const trip = {
            originLabel: origin.label,
            distanceM: route.distanceM,
            durationS: route.durationS,
            stops: stops.map(({ id, name, address, location }) => ({ placeId: id, name, address, location })),
        };
        await api("POST", "/trips", trip, { "Idempotency-Key": saveKey });
        setSavedKey(saveKey);
        onSaved();
    }

    if (stops.length === 0) return null;
    if (!origin) return <p className="note">Set a starting point to get a route.</p>;

    return (
        <section>
            <h2>Route</h2>
            {!planned && (
                <button type="button" disabled={busy} onClick={() => run(() => getRoute(origin))}>
                    {busy ? "Finding a route…" : "Get route"}
                </button>
            )}
            {planned && (
                <>
                    <p className="route-summary">
                        <strong>{durationText(planned.route.durationS)}</strong> · {distanceText(planned.route.distanceM)}
                    </p>
                    <p>
                        Arrive around {timeText(planned.arrival)} if you leave now.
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
            )}
            {error && <p className="error">{error}</p>}
        </section>
    );
}
