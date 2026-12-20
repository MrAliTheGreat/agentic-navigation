import { afterEach, describe, expect, it, vi } from "vitest";
import { createGoogleMapsProvider, dailyCallLimit } from "../src/maps/google";

// No test here reaches Google: the token and fetch are stubs.
function providerWith(dailyLimit: number, ...statuses: number[]) {
    const fetch = vi.fn(async () => {
        const status = statuses.shift() ?? 200;
        return new Response(JSON.stringify(status === 200 ? { places: [] } : { error: { message: "Busy" } }), { status });
    });
    const maps = createGoogleMapsProvider({ projectId: "test-project", dailyLimit, getAccessToken: async () => "test-token", fetch });
    return { maps, fetch };
}

afterEach(() => {
    vi.useRealTimers();
});

describe("createGoogleMapsProvider", () => {
    it("is not labelled simulated", () => {
        expect(providerWith(10).maps.simulated).toBe(false);
    });

    it("stops calling Google once the daily limit is used up", async () => {
        const { maps, fetch } = providerWith(2);
        await maps.searchPlaces({ text: "mall" });
        await maps.searchPlaces({ text: "mall" });

        await expect(maps.searchPlaces({ text: "mall" })).rejects.toThrow(/call limit/);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("counts a retry as a call, since Google bills it", async () => {
        const { maps, fetch } = providerWith(1, 503);
        await expect(maps.searchPlaces({ text: "mall" })).rejects.toThrow(/call limit/);
        expect(fetch).toHaveBeenCalledTimes(1);
    });
});

describe("dailyCallLimit", () => {
    it("starts counting again on the next UTC day", () => {
        vi.useFakeTimers();
        const countCall = dailyCallLimit(1);

        vi.setSystemTime(new Date("2026-12-20T23:59:00Z"));
        countCall();
        expect(() => countCall()).toThrow(/call limit/);

        vi.setSystemTime(new Date("2026-12-21T00:01:00Z"));
        expect(() => countCall()).not.toThrow();
    });
});
