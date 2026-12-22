import { distanceM, offsetM } from "../../server/src/maps/geo";
import type { LatLng } from "../../server/src/maps/provider";

const OFF_ROUTE_M = 50;
const OFF_ROUTE_READINGS = 3;
const REACHED_M = 100;

type Position = { location: LatLng; accuracyM: number };

export type Progress = {
    nextStop: number;
    routeLeft: number;
    offRouteReadings: number;
};

export const startOfTrip: Progress = { nextStop: 0, routeLeft: 1, offRouteReadings: 0 };

type Offset = { x: number; y: number };

// Where along a piece of road its closest spot to the point is: 0 at its start, 1 at its end.
function closestShare(piece: Offset, toPoint: Offset) {
    const lengthSquared = piece.x ** 2 + piece.y ** 2;
    if (lengthSquared === 0) return 0;
    const share = (toPoint.x * piece.x + toPoint.y * piece.y) / lengthSquared;
    return Math.min(1, Math.max(0, share));
}

// Finds the spot on the route closest to a point: how far away it is, and how much of the route comes after it.
export function locateOnRoute(point: LatLng, path: LatLng[]) {
    let closest = { distanceM: Infinity, leftM: 0 };
    let lengthM = 0;

    for (let i = path.length - 2; i >= 0; i--) {
        const piece = offsetM(path[i], path[i + 1]);
        const toPoint = offsetM(path[i], point);
        const pieceM = Math.hypot(piece.x, piece.y);
        const share = closestShare(piece, toPoint);
        const awayM = Math.hypot(toPoint.x - share * piece.x, toPoint.y - share * piece.y);

        if (awayM < closest.distanceM) closest = { distanceM: awayM, leftM: lengthM + (1 - share) * pieceM };
        lengthM += pieceM;
    }
    return { ...closest, lengthM };
}

type Route = { stops: { location: LatLng }[]; path: LatLng[] };

export function updateProgress(progress: Progress, { location, accuracyM }: Position, { stops, path }: Route): Progress {
    const { distanceM: awayM, leftM, lengthM } = locateOnRoute(location, path);
    const isOffRoute = awayM > OFF_ROUTE_M + accuracyM;
    const nextStop = stops[progress.nextStop];
    const reachedNextStop = nextStop && distanceM(location, nextStop.location) <= REACHED_M;
    return {
        nextStop: reachedNextStop ? progress.nextStop + 1 : progress.nextStop,
        routeLeft: lengthM === 0 ? 0 : leftM / lengthM,
        offRouteReadings: isOffRoute ? progress.offRouteReadings + 1 : 0,
    };
}

export function needsNewRoute(progress: Progress) {
    return progress.offRouteReadings >= OFF_ROUTE_READINGS;
}

export function arrivalTime(trip: { stops: { minutes: number }[]; durationS: number }, { nextStop, routeLeft }: Progress, now: Date) {
    const stopsOnTheWay = trip.stops.slice(nextStop, -1);
    const minutesAtStops = stopsOnTheWay.reduce((total, stop) => total + stop.minutes, 0);
    return new Date(now.getTime() + routeLeft * trip.durationS * 1000 + minutesAtStops * 60_000);
}
