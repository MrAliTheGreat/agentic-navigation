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

export type SearchPlacesInput = {
    text: string;
    near?: LatLng;
    alongPath?: LatLng[];
    type?: string;
};

export type ComputeRouteInput = {
    origin: LatLng;
    destination: LatLng;
    intermediates: LatLng[];
    optimizeOrder: boolean;
};

export type Route = {
    distanceM: number;
    durationS: number;
    path: LatLng[];
    waypointOrder: number[];
};

export interface MapsProvider {
    simulated: boolean;
    searchPlaces(input: SearchPlacesInput): Promise<Place[]>;
    computeRoute(input: ComputeRouteInput): Promise<Route>;
}
