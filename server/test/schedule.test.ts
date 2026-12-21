import { describe, expect, it } from "vitest";
import { type DraftTrip, findDeadline, scheduleTrip } from "../src/ai/schedule";
import { createFakeMapsProvider } from "../src/maps/fake";
import type { MapsProvider } from "../src/maps/provider";

// St. John's in winter is 3.5 hours behind UTC, so 19:00 UTC is 15:30 there.
const NEWFOUNDLAND = -210;
const now = new Date("2026-12-21T19:00:00Z");

const place = (name: string, minutes: number) => ({
    id: name, name, address: null, location: { lat: 47.56, lng: -52.71 }, types: [], description: null, accessibleParking: null, minutes,
});

// 20 minutes of driving, 5 at the gas station and 15 at the café. The mall's own 45 minutes don't count.
const trip: DraftTrip = {
    origin: { lat: 47.56, lng: -52.71 },
    stops: [place("Gas", 5), place("Café", 15), place("Mall", 45)],
    route: { distanceM: 9000, durationS: 1200, path: [] },
};

// Every route it computes takes 10 minutes per stop, so leaving one out saves driving time too.
const maps: MapsProvider = {
    ...createFakeMapsProvider(),
    computeRoute: async ({ stops }) => ({ distanceM: 1, durationS: stops.length * 600, path: [] }),
};

describe("findDeadline", () => {
    const deadline = (arriveBy: string, at: string) => findDeadline({ ...trip, arriveBy }, new Date(at), NEWFOUNDLAND)?.toISOString();

    it("reads a clock time as the user's local time", () => {
        expect(deadline("16:30", "2026-12-21T19:00:00Z")).toBe("2026-12-21T20:00:00.000Z");
    });

    it("uses the user's day, even when UTC is already on the next one", () => {
        expect(deadline("23:00", "2026-12-22T02:00:00Z")).toBe("2026-12-22T02:30:00.000Z");
    });

    it("means tomorrow when that time has passed today", () => {
        expect(deadline("07:00", "2026-12-22T02:00:00Z")).toBe("2026-12-22T10:30:00.000Z");
    });

    it("counts minutes from now, and is null without a deadline", () => {
        expect(findDeadline({ ...trip, arriveWithinMinutes: 20 }, now, NEWFOUNDLAND)?.toISOString()).toBe("2026-12-21T19:20:00.000Z");
        expect(findDeadline(trip, now, NEWFOUNDLAND)).toBeNull();
    });
});

describe("scheduleTrip", () => {
    it("adds driving and the time at stops, and fits a deadline met to the minute", async () => {
        const schedule = await scheduleTrip({ ...trip, arriveWithinMinutes: 40 }, maps, now, NEWFOUNDLAND);
        expect(schedule.arrival.toISOString()).toBe("2026-12-21T19:40:00.000Z");
        expect(schedule).toMatchObject({ minutesLate: 0, alternatives: [] });
    });

    it("says how late it is, and what leaving out each stop would change", async () => {
        const schedule = await scheduleTrip({ ...trip, arriveWithinMinutes: 25 }, maps, now, NEWFOUNDLAND);
        expect(schedule.minutesLate).toBe(15);
        expect(schedule.alternatives).toEqual([
            { without: "Gas", arrival: new Date("2026-12-21T19:35:00Z"), minutesLate: 10 },
            { without: "Café", arrival: new Date("2026-12-21T19:25:00Z"), minutesLate: 0 },
        ]);
    });

    it("still answers when the maps fail while looking for alternatives", async () => {
        const broken = createFakeMapsProvider({ computeRoute: { kind: "unavailable", times: Infinity } });
        const schedule = await scheduleTrip({ ...trip, arriveWithinMinutes: 25 }, broken, now, NEWFOUNDLAND);
        expect(schedule).toMatchObject({ minutesLate: 15, alternatives: [] });
    });
});
