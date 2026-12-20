import type { LatLng } from "./provider";

const EARTH_RADIUS_M = 6_371_000;
const METERS_PER_DEGREE = (2 * Math.PI * EARTH_RADIUS_M) / 360;

export function distanceM(a: LatLng, b: LatLng) {
    const x = (b.lng - a.lng) * METERS_PER_DEGREE * Math.cos((a.lat * Math.PI) / 180);
    const y = (b.lat - a.lat) * METERS_PER_DEGREE;
    return Math.hypot(x, y);
}

export function distanceToPathM(point: LatLng, path: LatLng[]) {
    if (path.length === 1) return distanceM(point, path[0]);

    const metersPerDegreeLng = METERS_PER_DEGREE * Math.cos((point.lat * Math.PI) / 180);
    const toXY = (p: LatLng) => ({ x: (p.lng - point.lng) * metersPerDegreeLng, y: (p.lat - point.lat) * METERS_PER_DEGREE });

    let best = Infinity;
    for (let i = 0; i < path.length - 1; i++) {
        const a = toXY(path[i]);
        const b = toXY(path[i + 1]);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSquared));
        best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
    }
    return best;
}

// Visits the closest remaining stop each time and returns the order as indexes into stops.
// Done here rather than by Google, whose own stop-order optimization bills every route call at the Pro rate.
export function closestFirstOrder(start: LatLng, stops: LatLng[]) {
    const order: number[] = [];
    let current = start;

    while (order.length < stops.length) {
        let closest = -1;
        for (let i = 0; i < stops.length; i++) {
            if (order.includes(i)) continue;
            if (closest === -1 || distanceM(current, stops[i]) < distanceM(current, stops[closest])) {
                closest = i;
            }
        }
        order.push(closest);
        current = stops[closest];
    }
    return order;
}
