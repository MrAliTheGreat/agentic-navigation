import { useEffect, useEffectEvent, useRef, useState } from "react";
import { distanceM } from "../../server/src/maps/geo";
import type { LatLng, Route } from "../../server/src/maps/provider";
import { api } from "./api";
import type { CurrentTrip } from "./CurrentTripSection";
import { isOffRoute, startOfTrip, updateProgress } from "./navigation";

const REROUTE_WAIT_MS = 30_000;
const REROUTE_MOVE_M = 50;

type Options = { onMove: (location: LatLng) => void; onNewRoute: (tripId: string, route: Route) => void };

export function useDriving(trip: CurrentTrip | null, { onMove, onNewRoute }: Options) {
    const [driving, setDriving] = useState(false);
    const [progress, setProgress] = useState(startOfTrip);
    const [gpsProblem, setGpsProblem] = useState<string | null>(null);
    const [routeProblem, setRouteProblem] = useState<string | null>(null);
    const lastReroute = useRef<{ time: number; from: LatLng } | null>(null);

    const arrived = trip !== null && progress.nextStop === trip.stops.length;

    useEffect(() => {
        setProgress(startOfTrip);
        setRouteProblem(null);
        if (!trip) setDriving(false);
    }, [trip?.id]);

    const onReading = useEffectEvent(({ coords }: GeolocationPosition) => {
        if (!trip) return;
        const location = { lat: coords.latitude, lng: coords.longitude };
        const next = updateProgress(progress, { location, accuracyM: coords.accuracy }, trip);
        setProgress(next);
        setGpsProblem(null);
        onMove(location);
        if (isOffRoute(next)) reroute(trip, location, next.nextStop);
        else setRouteProblem(null);
    });

    async function reroute({ id, stops }: CurrentTrip, from: LatLng, nextStop: number) {
        const last = lastReroute.current;
        if (last && (Date.now() - last.time < REROUTE_WAIT_MS || distanceM(last.from, from) < REROUTE_MOVE_M)) return;
        lastReroute.current = { time: Date.now(), from };
        try {
            const stopsLeft = stops.slice(nextStop).map((stop) => stop.location);
            const { route } = await api<{ route: Route }>("POST", "/routes", { origin: from, stops: stopsLeft });
            onNewRoute(id, route);
            setRouteProblem(null);
            setProgress((now) => ({ ...now, routeLeft: 1, offRouteReadings: 0 }));
        } catch (err) {
            setRouteProblem(`You left the route, and there's no new one yet. ${(err as Error).message}`);
        }
    }

    useEffect(() => {
        if (!driving || arrived) return;
        const watch = navigator.geolocation.watchPosition(
            onReading,
            () => setGpsProblem("Can't see your position right now. Check that location access is on."),
            { enableHighAccuracy: true },
        );
        return () => navigator.geolocation.clearWatch(watch);
    }, [driving, arrived]);

    return {
        driving,
        arrived,
        progress,
        problem: gpsProblem ?? routeProblem,
        start: () => setDriving(true),
        stop: () => setDriving(false),
    };
}
