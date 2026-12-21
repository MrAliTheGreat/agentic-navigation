import type { LatLng, MapsProvider, Place, Route } from "../maps/provider";

const MINUTE_MS = 60_000;
const MAX_ALTERNATIVES = 3;

// Rough minutes spent at each kind of place. Fixed guesses, not real data, and labelled that way wherever they're shown.
export const STOP_MINUTES = {
    gas_station: 5,
    electric_vehicle_charging_station: 30,
    pharmacy: 10,
    cafe: 15,
    coffee_shop: 10,
    restaurant: 45,
    grocery_store: 25,
    supermarket: 30,
    convenience_store: 5,
    shopping_mall: 45,
    bank: 10,
    post_office: 10,
};

export type Stop = Place & { minutes: number };

export type DraftTrip = {
    origin: LatLng;
    stops: Stop[];
    route: Route;
    arriveBy?: string;
    arriveWithinMinutes?: number;
};

export type Schedule = {
    arrival: Date;
    deadline: Date | null;
    minutesLate: number;
    alternatives: { without: string; arrival: Date; minutesLate: number }[];
};

function addMinutes(time: Date, minutes: number) {
    return new Date(time.getTime() + minutes * MINUTE_MS);
}

// The user's local clock at that moment, such as "16:30".
export function clockTime(time: Date, utcOffsetMin: number) {
    return addMinutes(time, utcOffsetMin).toISOString().slice(11, 16);
}

export function findDeadline({ arriveBy, arriveWithinMinutes }: DraftTrip, now: Date, utcOffsetMin: number) {
    if (arriveWithinMinutes) return addMinutes(now, arriveWithinMinutes);
    if (!arriveBy) return null;

    const local = addMinutes(now, utcOffsetMin);
    const [hours, minutes] = arriveBy.split(":").map(Number);
    local.setUTCHours(hours, minutes, 0, 0);

    const deadline = addMinutes(local, -utcOffsetMin);
    // "By 9:00" said at 11 pm means tomorrow morning.
    return deadline < now ? addMinutes(deadline, 24 * 60) : deadline;
}

function findArrival(now: Date, route: Route, stops: Stop[]) {
    const minutesAtStops = stops.slice(0, -1).reduce((total, stop) => total + stop.minutes, 0);
    return addMinutes(now, route.durationS / 60 + minutesAtStops);
}

function findMinutesLate(arrival: Date, deadline: Date | null) {
    return deadline ? Math.max(0, Math.ceil((arrival.getTime() - deadline.getTime()) / MINUTE_MS)) : 0;
}

async function findAlternatives(trip: DraftTrip, maps: MapsProvider, now: Date, deadline: Date | null) {
    const stopsOnTheWay = trip.stops.slice(0, -1).slice(0, MAX_ALTERNATIVES);
    return Promise.all(
        stopsOnTheWay.map(async (skipped) => {
            const stops = trip.stops.filter((stop) => stop !== skipped);
            const route = await maps.computeRoute({ origin: trip.origin, stops: stops.map((stop) => stop.location) });
            const arrival = findArrival(now, route, stops);
            return { without: skipped.name, arrival, minutesLate: findMinutesLate(arrival, deadline) };
        }),
    );
}

export async function scheduleTrip(trip: DraftTrip, maps: MapsProvider, now: Date, utcOffsetMin: number): Promise<Schedule> {
    const deadline = findDeadline(trip, now, utcOffsetMin);
    const arrival = findArrival(now, trip.route, trip.stops);
    const minutesLate = findMinutesLate(arrival, deadline);
    const alternatives = minutesLate > 0 ? await findAlternatives(trip, maps, now, deadline).catch(() => []) : [];
    return { arrival, deadline, minutesLate, alternatives };
}
