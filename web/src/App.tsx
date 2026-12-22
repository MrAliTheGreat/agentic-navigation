import { useState } from "react";
import type { Place } from "../../server/src/maps/provider";
import type { Origin, PlanReply } from "./api";
import { CurrentTripSection } from "./CurrentTripSection";
import { HistorySection } from "./HistorySection";
import { type PlannedRoute, ManualSection } from "./ManualSection";
import { MapView } from "./MapView";
import { PlannerSection } from "./PlannerSection";
import { StartingPoint } from "./StartingPoint";
import { type CurrentTrip, useCurrentTrip } from "./useCurrentTrip";

export function App() {
    const [origin, setOrigin] = useState<Origin | null>(null);
    const [reply, setReply] = useState<PlanReply | null>(null);
    // What the user asked the AI when it failed. It goes into the manual search, so they don't have to type it again.
    const [failedRequest, setFailedRequest] = useState("");
    const [stops, setStops] = useState<Place[]>([]);
    const [latestRoute, setLatestRoute] = useState<PlannedRoute | null>(null);
    const [savedCount, setSavedCount] = useState(0);
    // The user's position becomes the starting point, so changes to the trip are planned from where they are.
    const current = useCurrentTrip((location) => setOrigin({ label: "Current location", location }));

    const planned = latestRoute?.origin === origin && latestRoute?.stops === stops ? latestRoute : null;

    function changeStops(changed: Place[]) {
        setStops(changed);
        setReply(null);
    }

    // Saving a manual plan and confirming an AI plan both end here.
    function startTrip(trip: CurrentTrip) {
        current.begin(trip);
        setReply(null);
        setStops([]);
        setSavedCount(savedCount + 1);
    }

    function endTrip() {
        current.end();
        setReply(null);
    }

    function tripOnMap() {
        if (reply?.kind === "proposal") return { stops: reply.trip.stops, path: reply.path };
        if (current.trip && stops.length === 0) return current.trip;
        return { stops, path: planned?.route.path ?? null };
    }
    const onMap = tripOnMap();

    return (
        <div className="layout">
            <aside className="panel">
                <h1>Agentic Navigation</h1>
                <StartingPoint origin={origin} onChange={setOrigin} />
                <CurrentTripSection current={current} onEnd={endTrip} />
                <PlannerSection
                    origin={origin}
                    onOriginChange={setOrigin}
                    currentTrip={current.arrived ? null : current.trip}
                    visitedStops={current.progress.nextStop}
                    reply={reply}
                    onReply={setReply}
                    onFallback={setFailedRequest}
                    onConfirmed={startTrip}
                />
                <ManualSection
                    origin={origin}
                    stops={stops}
                    planned={planned}
                    searchText={failedRequest}
                    onStopsChange={changeStops}
                    onPlanned={setLatestRoute}
                    onSaved={startTrip}
                />
                <HistorySection savedCount={savedCount} />
            </aside>
            <MapView
                origin={origin?.location ?? null}
                stops={onMap.stops}
                path={onMap.path}
                follow={current.navigating && onMap === current.trip}
            />
        </div>
    );
}
