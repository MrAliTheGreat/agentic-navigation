import type { Place, Route } from "../../server/src/maps/provider";
import { type Origin, computeRoute, saveTrip, useAction } from "./api";
import { distanceText, durationText, timeText } from "./format";
import { PlaceSearch } from "./PlaceSearch";
import type { CurrentTrip } from "./useCurrentTrip";

// Google charges more for a route with more than 10 stops before the destination.
const MAX_STOPS = 11;

export type PlannedRoute = { origin: Origin; stops: Place[]; route: Route; simulated: boolean; arrival: Date; saveKey: string };

type RouteProps = {
    stops: Place[];
    planned: PlannedRoute | null;
    onPlanned: (planned: PlannedRoute) => void;
    onSaved: (trip: CurrentTrip) => void;
};

type Props = RouteProps & { origin: Origin | null; searchText: string; onStopsChange: (stops: Place[]) => void };

export function ManualSection({ origin, stops, planned, searchText, onStopsChange, onPlanned, onSaved }: Props) {
    const onTheWay = stops.slice(0, -1);
    const destination = stops.slice(-1);

    return (
        <section>
            <h2>Plan it yourself</h2>
            <ol className="stops">
                {stops.map((stop, index) => (
                    <li key={`${index}-${stop.id}`}>
                        <span>
                            {stop.name}
                            {index === onTheWay.length && <span className="note"> (destination)</span>}
                        </span>
                        <button
                            type="button"
                            className="link"
                            aria-label={`Remove ${stop.name}`}
                            onClick={() => onStopsChange(stops.filter((_, i) => i !== index))}
                        >
                            Remove
                        </button>
                    </li>
                ))}
            </ol>
            {stops.length < MAX_STOPS && (
                <PlaceSearch
                    key={searchText}
                    initialText={searchText.slice(0, 200)}
                    label={stops.length === 0 ? "Where do you want to go?" : "Add a stop on the way"}
                    near={origin?.location}
                    onPick={(place) => onStopsChange([...onTheWay, place, ...destination])}
                />
            )}
            {stops.length > 0 && !origin && <p className="note">Set a starting point to get a route.</p>}
            {stops.length > 0 && origin && (
                <RouteDetails origin={origin} stops={stops} planned={planned} onPlanned={onPlanned} onSaved={onSaved} />
            )}
        </section>
    );
}

function RouteDetails({ origin, stops, planned, onPlanned, onSaved }: RouteProps & { origin: Origin }) {
    const { busy, error, run } = useAction();

    async function getRoute() {
        const { route, simulated } = await computeRoute(origin.location, stops);
        const arrival = new Date(Date.now() + route.durationS * 1000);
        onPlanned({ origin, stops, route, simulated, arrival, saveKey: crypto.randomUUID() });
    }

    async function save({ route, saveKey }: PlannedRoute) {
        const { distanceM, durationS, path } = route;
        const { trip } = await saveTrip({ originLabel: origin.label, distanceM, durationS, stops }, saveKey);
        onSaved({ ...trip, path });
    }

    return (
        <>
            {!planned && (
                <button type="button" disabled={busy} onClick={() => run(getRoute)}>
                    {busy ? "Finding a route…" : "Get route"}
                </button>
            )}
            {planned && (
                <>
                    <p className="route-summary">
                        <strong>{durationText(planned.route.durationS)}</strong> · {distanceText(planned.route.distanceM)}
                    </p>
                    <p>Arrive around {timeText(planned.arrival)} if you leave now.</p>
                    <p className="note">Driving time only, without live traffic or time spent at stops.</p>
                    {planned.simulated && <p className="note">Simulated route: straight lines, not real roads.</p>}
                    <button type="button" disabled={busy} onClick={() => run(() => save(planned))}>
                        {busy ? "Saving…" : "Save trip"}
                    </button>
                </>
            )}
            {error && <p className="error">{error}</p>}
        </>
    );
}
