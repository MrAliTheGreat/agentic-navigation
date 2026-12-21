// Plans one trip with the real Gemini and simulated places: about 4 calls, well under one cent. Run: npm run smoke:gemini
import { newConversation } from "../src/ai/conversations";
import { createGeminiModel } from "../src/ai/gemini";
import { planTrip } from "../src/ai/planner";
import { loadDotEnv } from "../src/config";
import { createFakeMapsProvider } from "../src/maps/fake";

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
    console.error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");
    process.exit(1);
}

const model = createGeminiModel({ projectId });
const request = {
    message: "Take me to the Avalon Mall and stop for gas on the way. I need to be there within an hour.",
    origin: { lat: 47.5615, lng: -52.712 },
    utcOffsetMin: -210,
    conversation: newConversation("smoke-test"),
};
const startedAt = Date.now();
const reply = await planTrip(request, model, createFakeMapsProvider());
console.log(`${model.name} answered with a ${reply.kind} after ${Date.now() - startedAt} ms`);

if (reply.kind !== "proposal") {
    console.error(reply);
    process.exit(1);
}
console.log(`${reply.trip.stops.map((stop) => stop.name).join(" → ")}, ${reply.schedule.minutesLate} minutes late`);
console.log("Gemini works.");
