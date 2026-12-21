import { FAKE_PLACES } from "./fake-places";
import { distanceM } from "./geo";
import { MapsError, type MapsErrorKind, type MapsProvider, type Place } from "./provider";

const SPEED_MPS = 40 / 3.6;
const MAX_RESULTS = 5;
const IGNORED_WORDS = new Set(["the", "and", "for", "with", "take", "find", "near", "stop", "some", "want", "need", "get"]);

function words(text: string) {
    const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return (plain.match(/[a-z0-9]+/g) ?? []).map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word));
}

function matchScore(queryWords: string[], place: Place) {
    const placeWords = new Set(words(`${place.name} ${place.types.join(" ").replaceAll("_", " ")}`));
    return queryWords.filter((word) => placeWords.has(word)).length;
}

export type Fault = { kind: MapsErrorKind; times: number };
export type FakeFaults = { searchPlaces?: Fault; computeRoute?: Fault };

export function createFakeMapsProvider(faults: FakeFaults = {}): MapsProvider {
    const planned = structuredClone(faults);

    function failIfPlanned(fault: Fault | undefined) {
        if (!fault || fault.times === 0) return;
        fault.times--;
        throw new MapsError(fault.kind);
    }

    return {
        simulated: true,

        async searchPlaces({ text, near, type }) {
            failIfPlanned(planned.searchPlaces);
            const queryWords = words(text).filter((word) => word.length >= 3 && !IGNORED_WORDS.has(word));
            const distance = (place: Place) => (near ? distanceM(place.location, near) : 0);

            const matches = FAKE_PLACES.filter((place) => (type ? place.types.includes(type) : matchScore(queryWords, place) > 0));
            matches.sort((a, b) => matchScore(queryWords, b) - matchScore(queryWords, a) || distance(a) - distance(b));
            return structuredClone(matches.slice(0, MAX_RESULTS));
        },

        async computeRoute({ origin, stops }) {
            failIfPlanned(planned.computeRoute);
            const path = [origin, ...stops];
            let distance = 0;
            for (let i = 1; i < path.length; i++) distance += distanceM(path[i - 1], path[i]);
            return { distanceM: Math.round(distance), durationS: Math.round(distance / SPEED_MPS), path };
        },
    };
}
