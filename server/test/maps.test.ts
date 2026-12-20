import { describe, expect, it } from "vitest";
import { checkedMapsProvider } from "../src/maps/checked";
import { createFakeMapsProvider } from "../src/maps/fake";
import { distanceM, distanceToPathM } from "../src/maps/geo";
import { MapsError, type MapsProvider } from "../src/maps/provider";

const maps = createFakeMapsProvider();
const downtown = { lat: 47.5615, lng: -52.712 };
const avalonMall = { lat: 47.5615, lng: -52.7545 };

describe("geo", () => {
    it("measures one degree of latitude as about 111 km", () => {
        expect(distanceM({ lat: 47, lng: -52 }, { lat: 48, lng: -52 })).toBeCloseTo(111_195, -1);
    });

    it("measures one degree of longitude in St. John's as about 75 km", () => {
        expect(distanceM({ lat: 47.56, lng: -53 }, { lat: 47.56, lng: -52 })).toBeCloseTo(75_000, -2);
    });

    it("measures the distance to the closest point of a path", () => {
        const path = [
            { lat: 47.56, lng: -52.75 },
            { lat: 47.56, lng: -52.7 },
        ];
        // 0.001 degrees of latitude north of the middle of the segment is about 111 m.
        expect(distanceToPathM({ lat: 47.561, lng: -52.725 }, path)).toBeCloseTo(111, 0);
    });
});

describe("fake searchPlaces", () => {
    it("returns every mall for an ambiguous 'the mall'", async () => {
        const places = await maps.searchPlaces({ text: "the mall" });
        expect(places).toHaveLength(3);
        expect(places.every((place) => place.types.includes("shopping_mall"))).toBe(true);
    });

    it("ranks the mall that was named first", async () => {
        const places = await maps.searchPlaces({ text: "Avalon Mall" });
        expect(places[0].name).toBe("Avalon Mall");
    });

    it("returns nothing for a place that doesn't exist", async () => {
        expect(await maps.searchPlaces({ text: "Eiffel Tower" })).toEqual([]);
    });

    it("returns every place of a type, even when the words don't match", async () => {
        const places = await maps.searchPlaces({ text: "fuel", type: "gas_station" });
        expect(places.map((place) => place.name).sort()).toEqual(["Harbourside Fuel", "Kenmount Gas Bar", "Topsail Road Fuel"]);
    });

    it("sorts by distance from a nearby point", async () => {
        const places = await maps.searchPlaces({ text: "pharmacy", near: downtown });
        expect(places[0].name).toBe("Water Street Pharmacy");
    });

    it("keeps only places within 2 km of a path", async () => {
        const path = [downtown, avalonMall];
        const places = await maps.searchPlaces({ text: "pharmacy", alongPath: path });
        expect(places.map((place) => place.name)).toEqual(["Water Street Pharmacy", "Elizabeth Avenue Pharmacy"]);
    });

    it("returns copies, so callers can't change the fixtures", async () => {
        const [first] = await maps.searchPlaces({ text: "Avalon Mall" });
        first.name = "Changed";
        const [again] = await maps.searchPlaces({ text: "Avalon Mall" });
        expect(again.name).toBe("Avalon Mall");
    });
});

describe("fake computeRoute", () => {
    it("drives straight lines at 40 km/h", async () => {
        const route = await maps.computeRoute({ origin: downtown, destination: avalonMall, intermediates: [], optimizeOrder: false });
        const straightLine = distanceM(downtown, avalonMall);
        expect(route.distanceM).toBe(Math.round(straightLine));
        expect(route.durationS).toBe(Math.round(straightLine / (40 / 3.6)));
        expect(route.path).toEqual([downtown, avalonMall]);
    });

    it("keeps the given stop order unless asked to optimize", async () => {
        const far = { lat: 47.5363, lng: -52.7575 };
        const close = { lat: 47.563, lng: -52.7085 };
        const input = { origin: downtown, destination: avalonMall, intermediates: [far, close] };

        const kept = await maps.computeRoute({ ...input, optimizeOrder: false });
        const optimized = await maps.computeRoute({ ...input, optimizeOrder: true });

        expect(kept.waypointOrder).toEqual([0, 1]);
        expect(optimized.waypointOrder).toEqual([1, 0]);
        expect(optimized.distanceM).toBeLessThan(kept.distanceM);
    });
});

describe("fake faults", () => {
    const input = { text: "pharmacy" };

    it("fails only the first call with calls: first", async () => {
        const broken = createFakeMapsProvider({ searchPlaces: { kind: "error", calls: "first" } });
        await expect(broken.searchPlaces(input)).rejects.toMatchObject({ kind: "unavailable" });
        expect(await broken.searchPlaces(input)).toHaveLength(3);
    });

    it("fails every call with calls: all", async () => {
        const broken = createFakeMapsProvider({ searchPlaces: { kind: "error", calls: "all" } });
        await expect(broken.searchPlaces(input)).rejects.toBeInstanceOf(MapsError);
        await expect(broken.searchPlaces(input)).rejects.toBeInstanceOf(MapsError);
    });

    it("times out on demand", async () => {
        const broken = createFakeMapsProvider({ computeRoute: { kind: "timeout", calls: "all" } });
        const route = { origin: downtown, destination: avalonMall, intermediates: [], optimizeOrder: false };
        await expect(broken.computeRoute(route)).rejects.toMatchObject({ kind: "timeout" });
    });
});

describe("checkedMapsProvider", () => {
    const route = { origin: downtown, destination: avalonMall, intermediates: [], optimizeOrder: false };

    it("passes good results through unchanged", async () => {
        const checked = checkedMapsProvider(maps);
        expect(await checked.searchPlaces({ text: "pharmacy" })).toEqual(await maps.searchPlaces({ text: "pharmacy" }));
        expect(await checked.computeRoute(route)).toEqual(await maps.computeRoute(route));
    });

    it("rejects malformed places", async () => {
        const checked = checkedMapsProvider(createFakeMapsProvider({ searchPlaces: { kind: "malformed", calls: "all" } }));
        await expect(checked.searchPlaces({ text: "pharmacy" })).rejects.toMatchObject({ kind: "bad_response" });
    });

    it("rejects a malformed route", async () => {
        const checked = checkedMapsProvider(createFakeMapsProvider({ computeRoute: { kind: "malformed", calls: "all" } }));
        await expect(checked.computeRoute(route)).rejects.toMatchObject({ kind: "bad_response" });
    });

    it("rejects a route that skips a requested stop", async () => {
        const skipsAStop: MapsProvider = {
            ...maps,
            computeRoute: async () => ({ distanceM: 100, durationS: 10, path: [downtown, avalonMall], waypointOrder: [0] }),
        };
        const checked = checkedMapsProvider(skipsAStop);
        const twoStops = { ...route, intermediates: [downtown, avalonMall] };
        await expect(checked.computeRoute(twoStops)).rejects.toMatchObject({ kind: "bad_response" });
    });
});
