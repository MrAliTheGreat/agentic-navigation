import { describe, expect, it } from "vitest";
import { createFakeMapsProvider } from "../src/maps/fake";
import { closestFirst, distanceM } from "../src/maps/geo";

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

    it("orders stops by going to the closest one next", () => {
        const far = { name: "far", location: { lat: 47.5363, lng: -52.7575 } };
        const close = { name: "close", location: { lat: 47.563, lng: -52.7085 } };
        const middle = { name: "middle", location: { lat: 47.55, lng: -52.73 } };
        expect(closestFirst(downtown, [far, close, middle]).map((stop) => stop.name)).toEqual(["close", "middle", "far"]);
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

    it("returns copies, so callers can't change the fixtures", async () => {
        const [first] = await maps.searchPlaces({ text: "Avalon Mall" });
        first.name = "Changed";
        const [again] = await maps.searchPlaces({ text: "Avalon Mall" });
        expect(again.name).toBe("Avalon Mall");
    });
});

describe("fake computeRoute", () => {
    it("drives straight lines through the stops at 40 km/h", async () => {
        const stop = { lat: 47.563, lng: -52.7085 };
        const route = await maps.computeRoute({ origin: downtown, stops: [stop, avalonMall] });
        const distance = distanceM(downtown, stop) + distanceM(stop, avalonMall);
        expect(route).toEqual({
            distanceM: Math.round(distance),
            durationS: Math.round(distance / (40 / 3.6)),
            path: [downtown, stop, avalonMall],
        });
    });
});

describe("fake faults", () => {
    it("fail the planned number of times, then recover", async () => {
        const broken = createFakeMapsProvider({ searchPlaces: { kind: "timeout", times: 1 } });
        await expect(broken.searchPlaces({ text: "pharmacy" })).rejects.toMatchObject({ kind: "timeout" });
        expect(await broken.searchPlaces({ text: "pharmacy" })).toHaveLength(3);
    });

    it("can last forever, like an outage", async () => {
        const broken = createFakeMapsProvider({ computeRoute: { kind: "unavailable", times: Infinity } });
        for (let i = 0; i < 3; i++) {
            await expect(broken.computeRoute({ origin: downtown, stops: [avalonMall] })).rejects.toMatchObject({ kind: "unavailable" });
        }
    });
});
