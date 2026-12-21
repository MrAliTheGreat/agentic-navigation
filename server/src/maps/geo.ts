import type { LatLng } from "./provider";

const EARTH_RADIUS_M = 6_371_000;
const METERS_PER_DEGREE = (2 * Math.PI * EARTH_RADIUS_M) / 360;

// How many metres b is to the east (x) and to the north (y) of a.
export function offsetM(a: LatLng, b: LatLng) {
    const x = (b.lng - a.lng) * METERS_PER_DEGREE * Math.cos((a.lat * Math.PI) / 180);
    const y = (b.lat - a.lat) * METERS_PER_DEGREE;
    return { x, y };
}

export function distanceM(a: LatLng, b: LatLng) {
    const { x, y } = offsetM(a, b);
    return Math.hypot(x, y);
}

// Done here rather than by Google, whose own stop-order optimization bills every route call at the Pro rate.
export function closestFirst<Stop extends { location: LatLng }>(start: LatLng, stops: Stop[]) {
    const remaining = [...stops];
    const ordered: Stop[] = [];
    let current = start;

    while (remaining.length > 0) {
        let closest = remaining[0];
        for (const stop of remaining) {
            if (distanceM(current, stop.location) < distanceM(current, closest.location)) closest = stop;
        }
        ordered.push(closest);
        remaining.splice(remaining.indexOf(closest), 1);
        current = closest.location;
    }
    return ordered;
}
