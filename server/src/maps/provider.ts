export type LatLng = { lat: number; lng: number };

export type Place = {
    id: string;
    name: string;
    address: string | null;
    location: LatLng;
    types: string[];
    description: string | null;
    accessibleParking: boolean | null;
};

export type SearchPlacesInput = { text: string; near?: LatLng; type?: string };

export type ComputeRouteInput = { origin: LatLng; stops: LatLng[] };

export type Route = { distanceM: number; durationS: number; path: LatLng[] };

export interface MapsProvider {
    simulated: boolean;
    searchPlaces(input: SearchPlacesInput): Promise<Place[]>;
    computeRoute(input: ComputeRouteInput): Promise<Route>;
}

export type MapsErrorKind = "timeout" | "unavailable" | "bad_response" | "limit_reached" | "no_route";

function errorText(kind: MapsErrorKind) {
    if (kind === "no_route") return "No driving route connects these places.";
    if (kind === "timeout") return "The maps service didn't answer in time.";
    if (kind === "limit_reached") return "Today's limit for the maps service is used up. Try again tomorrow.";
    return "The maps service isn't working right now.";
}

export class MapsError extends Error {
    kind: MapsErrorKind;

    constructor(kind: MapsErrorKind) {
        super(errorText(kind));
        this.kind = kind;
    }
}
