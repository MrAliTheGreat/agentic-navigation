import { newConversation } from "../src/ai/conversations";
import type { ModelAdapter } from "../src/ai/model";
import { type PlannerReply, planTrip } from "../src/ai/planner";
import { createFakeMapsProvider } from "../src/maps/fake";
import type { EvalCase } from "./cases";

const DOWNTOWN = { lat: 47.5615, lng: -52.712 };

function describeReply(reply: PlannerReply) {
    if (reply.kind === "clarify") {
        const options = reply.options.map(({ place }) => place.name).join(", ") || "no options";
        return `Asked "${reply.question}" (${options})`;
    }
    if (reply.kind === "proposal") {
        const stops = reply.trip.stops.map((stop) => stop.name).join(" → ");
        const { deadline, minutesLate } = reply.schedule;
        return `Proposed ${stops}${deadline ? `, ${minutesLate} min late` : ""}`;
    }
    return `Fell back: ${reply.reason}`;
}

export async function runCase({ name, messages, expected, passed }: EvalCase, model: ModelAdapter) {
    const conversation = newConversation("eval");
    const maps = createFakeMapsProvider();
    const turns = [];
    for (const message of messages) {
        turns.push(await planTrip({ message, origin: DOWNTOWN, utcOffsetMin: -210, conversation }, model, maps));
    }

    const replies = turns.map((turn) => turn.reply);
    return {
        name,
        expected,
        actual: replies.map(describeReply).join(". Then: "),
        passed: passed(replies),
        traces: turns.map((turn) => turn.trace),
    };
}
