import { STJOHNS_PLACES } from "./fixtures/stjohns";
import { distanceM, distanceToPathM } from "./geo";
import { type ComputeRouteInput, type LatLng, MapsError, type MapsProvider, type Place, type Route, type SearchPlacesInput } from "./provider";

const SPEED_MPS = 40 / 3.6;
const MAX_RESULTS = 5;
const ALONG_PATH_MAX_M = 2_000;

const IGNORED_WORDS = new Set(["the", "and", "for", "with", "take", "find", "near", "stop", "some", "want", "need", "get"]);

function words(text: string) {
    const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return (plain.match(/[a-z0-9]+/g) ?? []).map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word));
}

function matchScore(queryWords: string[], place: Place) {
    const placeWords = new Set(words(`${place.name} ${place.types.join(" ").replaceAll("_", " ")}`));
    return queryWords.filter((word) => placeWords.has(word)).length;
}

function closestFirstOrder(start: LatLng, stops: LatLng[]) {
    const remaining = stops.map((_, index) => index);
    const order: number[] = [];
    let current = start;
    while (remaining.length > 0) {
        remaining.sort((a, b) => distanceM(current, stops[a]) - distanceM(current, stops[b]));
        const next = remaining.shift()!;
        order.push(next);
        current = stops[next];
    }
    return order;
}

export type Fault = "timeout" | "error" | "malformed";
// "first" breaks only the first call, so a retry can recover. "all" breaks every call, like an outage.
export type FaultPlan = { kind: Fault; calls: "first" | "all" };
export type FakeFaults = { searchPlaces?: FaultPlan; computeRoute?: FaultPlan };

function activeFault(plan: FaultPlan | undefined, callNumber: number) {
    if (!plan) return null;
    return plan.calls === "all" || callNumber === 1 ? plan.kind : null;
}

function throwIfFailing(fault: Fault | null) {
    if (fault === "timeout") throw new MapsError("timeout", "The maps provider timed out.");
    if (fault === "error") throw new MapsError("unavailable", "The maps provider is unavailable.");
}

export function createFakeMapsProvider(faults: FakeFaults = {}): MapsProvider {
    let searchCalls = 0;
    let routeCalls = 0;

    return {
        simulated: true,

        async searchPlaces({ text, near, alongPath, type }: SearchPlacesInput) {
            const fault = activeFault(faults.searchPlaces, ++searchCalls);
            throwIfFailing(fault);
            // Broken on purpose: required fields are missing.
            if (fault === "malformed") return [{ name: "Broken place" }] as unknown as Place[];

            const queryWords = words(text).filter((word) => word.length >= 3 && !IGNORED_WORDS.has(word));
            const onPath = alongPath && alongPath.length > 0 ? alongPath : null;
            const closeness = (place: Place) => {
                if (onPath) return distanceToPathM(place.location, onPath);
                return near ? distanceM(place.location, near) : 0;
            };

            return STJOHNS_PLACES.filter((place) => !type || place.types.includes(type))
                .map((place) => ({ place, score: matchScore(queryWords, place) }))
                // With a type, every place of that type counts and the words only rank them.
                .filter(({ place, score }) => (type || score > 0) && (!onPath || closeness(place) <= ALONG_PATH_MAX_M))
                .sort((a, b) => b.score - a.score || closeness(a.place) - closeness(b.place))
                .slice(0, MAX_RESULTS)
                // Copies, so a caller can't change the fixtures.
                .map(({ place }) => structuredClone(place));
        },

        async computeRoute({ origin, destination, intermediates, optimizeOrder }: ComputeRouteInput) {
            const fault = activeFault(faults.computeRoute, ++routeCalls);
            throwIfFailing(fault);
            // Broken on purpose: a negative distance and no path.
            if (fault === "malformed") return { distanceM: -1, durationS: 0, path: [], waypointOrder: [] } as Route;

            const waypointOrder = optimizeOrder ? closestFirstOrder(origin, intermediates) : intermediates.map((_, index) => index);
            const path = [origin, ...waypointOrder.map((index) => intermediates[index]), destination];

            let distance = 0;
            for (let i = 0; i < path.length - 1; i++) {
                distance += distanceM(path[i], path[i + 1]);
            }
            return {
                distanceM: Math.round(distance),
                durationS: Math.round(distance / SPEED_MPS),
                path,
                waypointOrder,
            };
        },
    };
}
