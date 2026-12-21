import { distanceM, offsetM } from "../../server/src/maps/geo";
import type { LatLng } from "../../server/src/maps/provider";

const OFF_ROUTE_M = 50;
const OFF_ROUTE_READINGS = 3;
const REACHED_M = 100;

export type Position = { location: LatLng; accuracyM: number };

export type Progress = {
    nextStop: number;
    routeLeft: number;
    offRouteReadings: number;
};

export const startOfTrip: Progress = { nextStop: 0, routeLeft: 1, offRouteReadings: 0 };

// Finds the spot on the route closest to a point: how far away it is, and how much of the route comes after it.
export function locateOnRoute(point: LatLng, path: LatLng[]) {
    let closest = { distanceM: Infinity, leftM: 0 };
    let lengthM = 0;

    for (let i = path.length - 2; i >= 0; i--) {
        const piece = offsetM(path[i], path[i + 1]);
        const toPoint = offsetM(path[i], point);
        const pieceM = Math.hypot(piece.x, piece.y);

        const along = pieceM === 0 ? 0 : (toPoint.x * piece.x + toPoint.y * piece.y) / pieceM ** 2;
        const t = Math.min(1, Math.max(0, along));
        const awayM = Math.hypot(toPoint.x - t * piece.x, toPoint.y - t * piece.y);

        if (awayM < closest.distanceM) closest = { distanceM: awayM, leftM: lengthM + (1 - t) * pieceM };
        lengthM += pieceM;
    }
    return { ...closest, lengthM };
}

type Trip = { stops: { location: LatLng }[]; path: LatLng[] };

export function updateProgress(progress: Progress, { location, accuracyM }: Position, { stops, path }: Trip): Progress {
    const route = locateOnRoute(location, path);
    const isOff = route.distanceM > OFF_ROUTE_M + accuracyM;
    const stop = stops[progress.nextStop];
    const reached = stop && distanceM(location, stop.location) <= REACHED_M;
    return {
        nextStop: reached ? progress.nextStop + 1 : progress.nextStop,
        routeLeft: route.lengthM === 0 ? 0 : route.leftM / route.lengthM,
        offRouteReadings: isOff ? progress.offRouteReadings + 1 : 0,
    };
}

export function isOffRoute(progress: Progress) {
    return progress.offRouteReadings >= OFF_ROUTE_READINGS;
}

export function arrivalTime(trip: { stops: { minutes?: number }[]; driveS: number }, { nextStop, routeLeft }: Progress, now: Date) {
    const stopsOnTheWay = trip.stops.slice(nextStop, -1);
    const minutesAtStops = stopsOnTheWay.reduce((total, stop) => total + (stop.minutes ?? 0), 0);
    return new Date(now.getTime() + routeLeft * trip.driveS * 1000 + minutesAtStops * 60_000);
}
