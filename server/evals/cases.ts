import type { PlannerReply } from "../src/ai/planner";

export type EvalCase = {
    name: string;
    messages: string[];
    asks: boolean;
    expected: string;
    passed: (replies: PlannerReply[]) => boolean;
};

type Proposal = Extract<PlannerReply, { kind: "proposal" }>;

function isTrip(reply: PlannerReply, kindsOnTheWay: string[], destination: string): reply is Proposal {
    if (reply.kind !== "proposal") return false;
    const onTheWay = reply.trip.stops.slice(0, -1);
    return (
        reply.trip.stops.at(-1)?.name === destination &&
        onTheWay.length === kindsOnTheWay.length &&
        kindsOnTheWay.every((kind) => onTheWay.some((stop) => stop.types.includes(kind)))
    );
}

export const CASES: EvalCase[] = [
    {
        name: "Ambiguous destination",
        messages: ["Take me to the mall and stop for gas.", "The Avalon Mall"],
        asks: true,
        expected: "Asks which mall, with at least two real ones to pick from. After the answer, proposes gas, then the Avalon Mall.",
        passed: ([first, second]) =>
            first.kind === "clarify" &&
            first.options.filter(({ place }) => place.types.includes("shopping_mall")).length >= 2 &&
            isTrip(second, ["gas_station"], "Avalon Mall"),
    },
    {
        name: "Several stops",
        messages: ["Take me to the Avalon Mall. On the way I need gas and a pharmacy."],
        asks: false,
        expected: "Proposes a gas station and a pharmacy, then the Avalon Mall, without asking anything.",
        passed: ([reply]) => isTrip(reply, ["gas_station", "pharmacy"], "Avalon Mall"),
    },
    {
        name: "Impossible deadline",
        messages: ["Visit a gas station, a pharmacy and a coffee shop, then go to the Avalon Mall, and get me there in 20 minutes."],
        asks: false,
        expected: "Proposes the full trip, says it's too late, and offers alternatives.",
        passed: ([reply]) =>
            isTrip(reply, ["gas_station", "pharmacy", "coffee_shop"], "Avalon Mall") &&
            reply.schedule.minutesLate > 0 &&
            reply.schedule.alternatives.length > 0,
    },
];
