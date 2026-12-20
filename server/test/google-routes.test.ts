import polyline from "@googlemaps/polyline-codec";
import { describe, expect, it, vi } from "vitest";
import { computeGoogleRoute } from "../src/maps/google/routes";
import type { GoogleClient } from "../src/maps/google/request";

// No test here reaches Google: fetch is replaced with a stub that returns a canned response.
function clientReturning(body: unknown) {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    const client: GoogleClient = { projectId: "test-project", getAccessToken: async () => "test-token", fetch };
    return { client, fetch };
}

function sentBody(fetch: ReturnType<typeof clientReturning>["fetch"]) {
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    return { body: JSON.parse(init.body as string), headers: init.headers as Record<string, string> };
}

const downtown = { lat: 47.5615, lng: -52.712 };
const avalonMall = { lat: 47.5615, lng: -52.7545 };
const farStop = { lat: 47.5363, lng: -52.7575 };
const closeStop = { lat: 47.563, lng: -52.7085 };
const line = polyline.encode([downtown, closeStop, avalonMall]);

describe("computeGoogleRoute", () => {
    it("asks for a route without live traffic or Google's stop optimization, the cheapest tier", async () => {
        const { client, fetch } = clientReturning({ routes: [{ distanceMeters: 3200, duration: "290s", polyline: { encodedPolyline: line } }] });

        await computeGoogleRoute(client, { origin: downtown, destination: avalonMall, intermediates: [], optimizeOrder: false });

        const { body, headers } = sentBody(fetch);
        expect(headers["X-Goog-FieldMask"]).toBe("routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline");
        expect(body.routingPreference).toBe("TRAFFIC_UNAWARE");
        expect(body.optimizeWaypointOrder).toBeUndefined();
        expect(body.departureTime).toBeUndefined();
        expect(body.origin).toEqual({ location: { latLng: { latitude: downtown.lat, longitude: downtown.lng } } });
    });

    it("orders the stops itself and sends them in that order", async () => {
        const { client, fetch } = clientReturning({ routes: [{ distanceMeters: 9000, duration: "800s", polyline: { encodedPolyline: line } }] });

        const route = await computeGoogleRoute(client, {
            origin: downtown,
            destination: avalonMall,
            intermediates: [farStop, closeStop],
            optimizeOrder: true,
        });

        expect(route.waypointOrder).toEqual([1, 0]);
        expect(sentBody(fetch).body.intermediates.map((stop: any) => stop.location.latLng.latitude)).toEqual([closeStop.lat, farStop.lat]);
    });

    it("turns Google's route into our Route shape", async () => {
        const { client } = clientReturning({ routes: [{ distanceMeters: 3200, duration: "290.4s", polyline: { encodedPolyline: line } }] });

        const route = await computeGoogleRoute(client, { origin: downtown, destination: avalonMall, intermediates: [], optimizeOrder: false });

        expect(route).toEqual({ distanceM: 3200, durationS: 290, path: [downtown, closeStop, avalonMall], waypointOrder: [] });
    });

    it("treats a missing distance and duration as 0, as Google leaves out zero values", async () => {
        const { client } = clientReturning({ routes: [{ polyline: { encodedPolyline: line } }] });
        const route = await computeGoogleRoute(client, { origin: downtown, destination: downtown, intermediates: [], optimizeOrder: false });
        expect(route).toMatchObject({ distanceM: 0, durationS: 0 });
    });

    it("reports no_route when Google finds no route", async () => {
        const { client } = clientReturning({});
        await expect(
            computeGoogleRoute(client, { origin: downtown, destination: avalonMall, intermediates: [], optimizeOrder: false }),
        ).rejects.toMatchObject({ kind: "no_route" });
    });

    it("rejects a route in an unexpected shape", async () => {
        const { client } = clientReturning({ routes: [{ distanceMeters: 100, duration: "ten minutes", polyline: { encodedPolyline: line } }] });
        await expect(
            computeGoogleRoute(client, { origin: downtown, destination: avalonMall, intermediates: [], optimizeOrder: false }),
        ).rejects.toMatchObject({ kind: "bad_response" });
    });
});
