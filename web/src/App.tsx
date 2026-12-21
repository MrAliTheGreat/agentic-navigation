import { useState } from "react";
import type { Place } from "../../server/src/maps/provider";
import { type CurrentTrip, CurrentTripSection } from "./CurrentTripSection";
import { HistorySection } from "./HistorySection";
import { MapView } from "./MapView";
import { PlaceSearch } from "./PlaceSearch";
import { type PlanReply, PlannerSection } from "./PlannerSection";
import { type PlannedRoute, RouteSection } from "./RouteSection";
import { type Origin, StartingPoint } from "./StartingPoint";
import { useDriving } from "./useDriving";

// Google charges more for a route with more than 10 stops before the destination.
const MAX_STOPS = 11;

export function App() {
    const [origin, setOrigin] = useState<Origin | null>(null);
    const [stops, setStops] = useState<Place[]>([]);
    const [latestRoute, setLatestRoute] = useState<PlannedRoute | null>(null);
    const [savedCount, setSavedCount] = useState(0);
    const [reply, setReply] = useState<PlanReply | null>(null);
    const [currentTrip, setCurrentTrip] = useState<CurrentTrip | null>(null);
    const drive = useDriving(currentTrip, {
        // The user's position becomes the starting point, so changes to the trip are planned from where they are.
        onMove: (location) => setOrigin({ label: "Current location", location }),
        onNewRoute: (tripId, { path, durationS }) =>
            setCurrentTrip((trip) => (trip?.id === tripId ? { ...trip, path, driveS: durationS } : trip)),
    });
    // What the user asked the AI when it failed. It goes into the manual search, so they don't have to type it again.
    const [failedRequest, setFailedRequest] = useState("");

    const planned = latestRoute?.origin === origin && latestRoute?.stops === stops ? latestRoute : null;

    function addStop(place: Place) {
        setStops([...stops.slice(0, -1), place, ...stops.slice(-1)]);
        setReply(null);
    }

    // Saving a manual plan and confirming an AI plan both end here.
    function startTrip(trip: CurrentTrip) {
        setCurrentTrip(trip);
        setSavedCount(savedCount + 1);
        setReply(null);
        setStops([]);
    }

    function endTrip() {
        setCurrentTrip(null);
        setReply(null);
    }

    function tripOnMap() {
        if (reply?.kind === "proposal") return { stops: reply.trip.stops, path: reply.path };
        if (currentTrip && stops.length === 0) return currentTrip;
        return { stops, path: planned?.route.path ?? null };
    }
    const onMap = tripOnMap();

    return (
        <div className="layout">
            <aside className="panel">
                <h1>Agentic Navigation</h1>
                <StartingPoint origin={origin} onChange={setOrigin} />
                {currentTrip && <CurrentTripSection trip={currentTrip} drive={drive} onEnd={endTrip} />}
                <PlannerSection
                    origin={origin}
                    currentTrip={drive.arrived ? null : currentTrip}
                    visitedStops={drive.progress.nextStop}
                    reply={reply}
                    onReply={setReply}
                    onFallback={setFailedRequest}
                    onConfirmed={startTrip}
                />
                <section>
                    <h2>Plan it yourself</h2>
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
                            key={failedRequest}
                            initialText={failedRequest.slice(0, 200)}
                            label={stops.length === 0 ? "Where do you want to go?" : "Add a stop on the way"}
                            near={origin?.location}
                            onPick={addStop}
                        />
                    )}
                </section>
                <RouteSection origin={origin} stops={stops} planned={planned} onPlan={setLatestRoute} onSaved={startTrip} />
                <HistorySection savedCount={savedCount} />
            </aside>
            <MapView origin={origin?.location ?? null} stops={onMap.stops} path={onMap.path} follow={drive.driving && onMap === currentTrip} />
        </div>
    );
}
