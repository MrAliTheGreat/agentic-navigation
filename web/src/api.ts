import { useState } from "react";
import type { LatLng, Place, Route } from "../../server/src/maps/provider";

export type Origin = { label: string; location: LatLng };

export function startingAt({ name, location }: Place): Origin {
    return { label: name, location };
}

export type Trip = {
    id: string;
    status: "proposed" | "confirmed" | "replaced";
    deadline: string | null;
    distanceM: number;
    durationS: number;
    createdAt: string;
    stops: { id: string; name: string; location: LatLng; minutes: number }[];
};

type PlanReplyBase = { conversationId: string; simulated: boolean };

// A real place the server found. The AI knows it by its ref.
export type Option = { ref: string; name: string; address: string | null };

export type Question = PlanReplyBase & { kind: "clarify"; question: string; options: Option[] };

export type Proposal = PlanReplyBase & {
    kind: "proposal";
    trip: Trip;
    path: LatLng[];
    schedule: {
        arrival: string;
        deadline: string | null;
        minutesLate: number;
        alternatives: { without: string; arrival: string; minutesLate: number }[];
    };
    unverified: string[];
};

export type PlanReply = Question | Proposal | (PlanReplyBase & { kind: "fallback" });

async function send<T>(method: string, path: string, body?: object, headers: Record<string, string> = {}): Promise<T> {
    const res = await fetch(`/api${path}`, {
        method,
        headers: { ...(body && { "Content-Type": "application/json" }), ...headers },
        body: body && JSON.stringify(body),
    }).catch(() => {
        throw new Error("Can't reach the server. Check your connection and try again.");
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error?.message ?? "The server isn't responding. Try again in a moment.");
    return data;
}

export function startSession() {
    return send<void>("POST", "/session");
}

export function searchPlaces(text: string, near?: LatLng) {
    const query = new URLSearchParams({ text, ...(near && { lat: String(near.lat), lng: String(near.lng) }) });
    return send<{ places: Place[]; simulated: boolean }>("GET", `/places/search?${query}`);
}

export function computeRoute(origin: LatLng, stops: { location: LatLng }[]) {
    const body = { origin, stops: stops.map((stop) => stop.location) };
    return send<{ route: Route; simulated: boolean }>("POST", "/routes", body);
}

type PlanRequest = { message: string; origin: Origin | null; conversationId?: string; tripId?: string; visitedStops?: number };

export function askPlanner(request: PlanRequest) {
    return send<PlanReply>("POST", "/plan", { ...request, utcOffsetMin: -new Date().getTimezoneOffset() });
}

export function confirmTrip(id: string) {
    // The key depends only on the trip, so confirming it twice can't do anything twice.
    return send<{ trip: Trip }>("POST", `/trips/${id}/confirm`, undefined, { "Idempotency-Key": `confirm-${id}` });
}

type NewTrip = { originLabel: string; distanceM: number; durationS: number; stops: Place[] };

export function saveTrip(trip: NewTrip, idempotencyKey: string) {
    return send<{ trip: Trip }>("POST", "/trips", trip, { "Idempotency-Key": idempotencyKey });
}

export function listTrips() {
    return send<{ trips: Trip[] }>("GET", "/trips");
}

export function deleteTrip(id: string) {
    return send<void>("DELETE", `/trips/${id}`);
}

export function deleteAllTrips() {
    return send<void>("DELETE", "/trips");
}

export function useAction() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function run(action: () => Promise<void>) {
        setBusy(true);
        setError(null);
        try {
            await action();
        } catch (err) {
            setError((err as Error).message);
        }
        setBusy(false);
    }

    return { busy, error, run };
}
