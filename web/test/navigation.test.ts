import { describe, expect, it } from "vitest";
import type { LatLng } from "../../server/src/maps/provider";
import { type Progress, arrivalTime, needsNewRoute, locateOnRoute, startOfTrip, updateProgress } from "../src/navigation";

// A map in metres around St. John's, so the distances in these tests are easy to read.
const at = (east: number, north: number): LatLng => ({ lat: 47.5 + north / 111_195, lng: -52.7 + east / 75_123 });

// 1 km east, then 1 km north, with a stop at the corner and the destination at the end.
const path = [at(0, 0), at(1000, 0), at(1000, 1000)];
const trip = { path, stops: [{ location: at(1000, 0) }, { location: at(1000, 1000) }] };

// Drives through the given positions, one GPS reading each.
function drive(positions: LatLng[], accuracyM = 10, from: Progress = startOfTrip) {
    return positions.reduce((progress, location) => updateProgress(progress, { location, accuracyM }, trip), from);
}

describe("locateOnRoute", () => {
    it.each([
        ["on the route, a quarter of the way", at(500, 0), 0, 1500],
        ["beside the route", at(500, 80), 80, 1500],
        ["beside the second piece", at(1060, 400), 60, 600],
        ["before the start", at(-300, 0), 300, 2000],
        ["past the end", at(1000, 1200), 200, 0],
    ])("measures a point %s", (_name, point, distance, left) => {
        const found = locateOnRoute(point, path);
        expect(Math.abs(found.distanceM - distance)).toBeLessThan(2);
        expect(Math.abs(found.leftM - left)).toBeLessThan(2);
    });
});

describe("arrivalTime", () => {
    const now = new Date("2026-12-21T12:00:00Z");
    const plan = { durationS: 1200, stops: [{ minutes: 5 }, { minutes: 15 }, { minutes: 45 }] };
    const minutesFromNow = (nextStop: number, routeLeft: number) =>
        (arrivalTime(plan, { nextStop, routeLeft, offRouteReadings: 0 }, now).getTime() - now.getTime()) / 60_000;

    it("is the driving that's left, plus the time at the stops that are left", () => {
        expect(minutesFromNow(0, 1)).toBe(40);
        expect(minutesFromNow(1, 0.5)).toBe(25);
        // Time at the destination doesn't delay the arrival there.
        expect(minutesFromNow(2, 0.25)).toBe(5);
    });
});

describe("updateProgress", () => {
    it("counts down the route and ticks off each stop", () => {
        const halfway = drive([at(100, 0), at(500, 0)]);
        expect(halfway.nextStop).toBe(0);
        expect(halfway.routeLeft).toBeCloseTo(0.75, 2);

        const pastTheStop = drive([at(950, 0), at(1000, 300)]);
        expect(pastTheStop.nextStop).toBe(1);

        const arrived = drive([at(1000, 0), at(1000, 950)]);
        expect(arrived.nextStop).toBe(trip.stops.length);
        expect(drive([at(1000, 1000)], 10, arrived).nextStop).toBe(trip.stops.length);
    });

    it("doesn't tick off a later stop before the one that comes first", () => {
        expect(drive([at(1000, 1000)]).nextStop).toBe(0);
    });

    it("is off the route only after three readings in a row", () => {
        const off = at(500, 200);
        expect(needsNewRoute(drive([off, off]))).toBe(false);
        expect(needsNewRoute(drive([off, off, off]))).toBe(true);
        expect(needsNewRoute(drive([off, off, at(500, 0), off]))).toBe(false);
    });

    it("allows for a GPS that isn't sure where it is", () => {
        const off = at(500, 200);
        expect(needsNewRoute(drive([off, off, off], 300))).toBe(false);
    });
});
