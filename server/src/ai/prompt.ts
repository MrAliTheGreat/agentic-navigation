import { readFileSync } from "node:fs";
import path from "node:path";
import { addPlace } from "./conversations";
import { type Stop, clockTime } from "./schedule";
import type { ToolContext } from "./tools";

// Any change to the prompt gets a new file and a new version, so every trace and eval result says which prompt made it.
export const PROMPT_VERSION = "planner.v1";

const PROMPT = readFileSync(path.join(import.meta.dirname, "prompts", `${PROMPT_VERSION}.md`), "utf8");

const ORIGIN_KNOWN = "The user's starting point is known. The tools use it automatically.";
const ORIGIN_UNKNOWN =
    "The user's starting point is unknown. Before planning a route, use `ask_user` to ask where they are starting from.";
const CHANGE_TRIP = `The user is already on a trip and wants to change it. Their message ends with that trip as data.
Plan the whole trip again with the change. Keep the other stops, their minutes and their order (\`keep_order\` true), and keep the deadline unless the user changes it.
Put a new stop where the user says, or else before the destination.`;

export function systemPrompt({ hasOrigin, changesTrip }: { hasOrigin: boolean; changesTrip: boolean }) {
    return [PROMPT, "# This request", hasOrigin ? ORIGIN_KNOWN : ORIGIN_UNKNOWN, changesTrip ? CHANGE_TRIP : ""].join("\n\n");
}

export type CurrentTrip = { stops: Stop[]; deadline: Date | null };

// A trip to change is added as data, with refs the model can use. It isn't part of the instructions,
// because place names come from outside.
export function userMessage(message: string, currentTrip: CurrentTrip | undefined, { conversation, now, utcOffsetMin }: ToolContext) {
    if (!currentTrip) return message;
    const { stops, deadline } = currentTrip;
    const trip = {
        stops_in_order: stops.map((stop) => ({ ref: addPlace(conversation, stop), name: stop.name, minutes: stop.minutes })),
        arrive_by: deadline && deadline > now ? clockTime(deadline, utcOffsetMin) : "no deadline",
    };
    return `${message}\n\nMy current trip: ${JSON.stringify(trip)}`;
}
