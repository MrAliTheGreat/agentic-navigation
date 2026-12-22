import { useEffect, useEffectEvent, useRef, useState } from "react";
import { distanceM } from "../../server/src/maps/geo";
import type { LatLng } from "../../server/src/maps/provider";
import { type Trip, computeRoute } from "./api";
import { needsNewRoute, startOfTrip, updateProgress } from "./navigation";

const REROUTE_WAIT_MS = 30_000;
const REROUTE_MOVE_M = 50;

export type CurrentTrip = Trip & { path: LatLng[] };

export function useCurrentTrip(onMove: (location: LatLng) => void) {
    const [trip, setTrip] = useState<CurrentTrip | null>(null);
    const [progress, setProgress] = useState(startOfTrip);
    const [navigating, setNavigating] = useState(false);
    const [gpsProblem, setGpsProblem] = useState<string | null>(null);
    const [routeProblem, setRouteProblem] = useState<string | null>(null);
    const lastReroute = useRef<{ time: number; from: LatLng } | null>(null);

    const arrived = trip !== null && progress.nextStop === trip.stops.length;

    function begin(newTrip: CurrentTrip) {
        setTrip(newTrip);
        setProgress(startOfTrip);
        setRouteProblem(null);
    }

    function end() {
        setTrip(null);
        setNavigating(false);
    }

    const onReading = useEffectEvent(({ coords }: GeolocationPosition) => {
        if (!trip) return;
        const location = { lat: coords.latitude, lng: coords.longitude };
        const updated = updateProgress(progress, { location, accuracyM: coords.accuracy }, trip);
        setProgress(updated);
        setGpsProblem(null);
        onMove(location);
        if (needsNewRoute(updated)) reroute(trip, location, updated.nextStop);
        else setRouteProblem(null);
    });

    function reroutedRecently(from: LatLng) {
        const last = lastReroute.current;
        if (!last) return false;
        return Date.now() - last.time < REROUTE_WAIT_MS || distanceM(last.from, from) < REROUTE_MOVE_M;
    }

    async function reroute({ id, stops }: CurrentTrip, from: LatLng, nextStop: number) {
        if (reroutedRecently(from)) return;
        lastReroute.current = { time: Date.now(), from };
        try {
            const { route } = await computeRoute(from, stops.slice(nextStop));
            const { path, durationS } = route;
            setTrip((current) => (current?.id === id ? { ...current, path, durationS } : current));
            setProgress((current) => ({ ...current, routeLeft: 1, offRouteReadings: 0 }));
            setRouteProblem(null);
        } catch (err) {
            setRouteProblem(`You left the route, and there's no new one yet. ${(err as Error).message}`);
        }
    }

    useEffect(() => {
        if (!navigating || arrived) return;
        const watch = navigator.geolocation.watchPosition(
            onReading,
            () => setGpsProblem("Can't see your position right now. Check that location access is on."),
            { enableHighAccuracy: true },
        );
        return () => navigator.geolocation.clearWatch(watch);
    }, [navigating, arrived]);

    return {
        trip,
        progress,
        navigating,
        arrived,
        problem: gpsProblem ?? routeProblem,
        begin,
        end,
        startNavigating: () => setNavigating(true),
        pauseNavigating: () => setNavigating(false),
    };
}
