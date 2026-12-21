import { loadDotEnv } from "../src/config";
import { createGoogleMapsProvider } from "../src/maps/google";

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
    console.error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");
    process.exit(1);
}

const maps = createGoogleMapsProvider({ projectId, dailyLimit: 4 });
const downtown = { lat: 47.5615, lng: -52.712 };

try {
    const places = await maps.searchPlaces({ text: "Avalon Mall", near: downtown });
    console.log(`1. Search "Avalon Mall": ${places.length} results`);
    for (const place of places) {
        console.log(`   - ${place.name} | ${place.address ?? "no address"} | ${place.location.lat}, ${place.location.lng}`);
    }
    if (places.length === 0) throw new Error("Expected at least one place.");

    const route = await maps.computeRoute({ origin: downtown, stops: [places[0].location] });
    const km = (route.distanceM / 1000).toFixed(1);
    const minutes = Math.round(route.durationS / 60);
    console.log(`2. Route downtown → ${places[0].name}: ${km} km, ${minutes} min without traffic, ${route.path.length} points`);

    console.log("Google maps work.");
} catch (err) {
    console.error(`Failed: ${(err as Error).message}`);
    process.exit(1);
}
