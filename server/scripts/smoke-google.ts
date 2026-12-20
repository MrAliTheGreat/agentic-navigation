import { loadDotEnv } from "../src/config";
import { checkedMapsProvider } from "../src/maps/checked";
import { createGoogleMapsProvider } from "../src/maps/google";
import { MapsError } from "../src/maps/provider";

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
    console.error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");
    process.exit(1);
}

const maps = checkedMapsProvider(createGoogleMapsProvider({ projectId, dailyLimit: 6 }));
const downtown = { lat: 47.5615, lng: -52.712 };

try {
    const places = await maps.searchPlaces({ text: "Avalon Mall", near: downtown });
    console.log(`1. Search "Avalon Mall": ${places.length} results`);
    for (const place of places) {
        console.log(`   - ${place.name} | ${place.address ?? "no address"} | ${place.location.lat}, ${place.location.lng}`);
    }
    if (places.length === 0) throw new Error("Expected at least one place.");

    const destination = places[0].location;
    const route = await maps.computeRoute({ origin: downtown, destination, intermediates: [], optimizeOrder: false });
    const km = (route.distanceM / 1000).toFixed(1);
    const minutes = Math.round(route.durationS / 60);
    console.log(`2. Route downtown → ${places[0].name}: ${km} km, ${minutes} min without traffic, ${route.path.length} points`);

    const gas = await maps.searchPlaces({ text: "gas station", alongPath: route.path, type: "gas_station" });
    console.log(`3. Gas stations along that route: ${gas.length}`);
    for (const place of gas) {
        console.log(`   - ${place.name} | ${place.address ?? "no address"}`);
    }

    console.log("Google maps work.");
} catch (err) {
    console.error(err instanceof MapsError ? `Failed (${err.kind}): ${err.message}` : err);
    process.exit(1);
}
