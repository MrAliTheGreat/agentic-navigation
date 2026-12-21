import { useState } from "react";
import type { Place } from "../../server/src/maps/provider";
import { HistorySection } from "./HistorySection";
import { MapView } from "./MapView";
import { PlaceSearch } from "./PlaceSearch";
import { type PlannedRoute, RouteSection } from "./RouteSection";
import { type Origin, StartingPoint } from "./StartingPoint";

// Google charges more for a route with more than 10 stops before the destination.
const MAX_STOPS = 11;

export function App() {
    const [origin, setOrigin] = useState<Origin | null>(null);
    const [stops, setStops] = useState<Place[]>([]);
    const [latestRoute, setLatestRoute] = useState<PlannedRoute | null>(null);
    const [savedCount, setSavedCount] = useState(0);

    const planned = latestRoute?.origin === origin && latestRoute?.stops === stops ? latestRoute : null;

    function addStop(place: Place) {
        setStops([...stops.slice(0, -1), place, ...stops.slice(-1)]);
    }

    return (
        <div className="layout">
            <aside className="panel">
                <h1>Agentic Navigation</h1>
                <StartingPoint origin={origin} onChange={setOrigin} />
                <section>
                    <h2>Your trip</h2>
                    <ol className="stops">
                        {stops.map((stop, index) => (
                            <li key={`${index}-${stop.id}`}>
                                <span>
                                    {stop.name}
                                    {index === stops.length - 1 && <span className="note"> (destination)</span>}
                                </span>
                                <button
                                    type="button"
                                    className="link"
                                    aria-label={`Remove ${stop.name}`}
                                    onClick={() => setStops(stops.filter((_, i) => i !== index))}
                                >
                                    Remove
                                </button>
                            </li>
                        ))}
                    </ol>
                    {stops.length < MAX_STOPS && (
                        <PlaceSearch
                            label={stops.length === 0 ? "Where do you want to go?" : "Add a stop on the way"}
                            near={origin?.location}
                            onPick={addStop}
                        />
                    )}
                </section>
                <RouteSection
                    origin={origin}
                    stops={stops}
                    planned={planned}
                    onPlan={setLatestRoute}
                    onSaved={() => setSavedCount(savedCount + 1)}
                />
                <HistorySection savedCount={savedCount} />
            </aside>
            <MapView origin={origin?.location ?? null} stops={stops} path={planned?.route.path ?? null} />
        </div>
    );
}
