import { z } from "zod";
import { closestFirst } from "../maps/geo";
import { type LatLng, MapsError, type MapsProvider, type Place } from "../maps/provider";
import { type Conversation, type KnownPlace, addPlace, addRoute } from "./conversations";
import type { ToolCall } from "./model";
import { STOP_MINUTES, type Schedule, type Stop, type TripPlan, findDeadline, scheduleTrip } from "./schedule";

export type ToolContext = {
    maps: MapsProvider;
    conversation: Conversation;
    origin: LatLng | null;
    now: Date;
    utcOffsetMin: number;
};

// These two end the model's turn: a question for the user, or a finished plan.
export type Question = { kind: "clarify"; question: string; options: { ref: string; place: Place }[] };
export type Proposal = { kind: "proposal"; trip: TripPlan; schedule: Schedule; unverified: string[] };

export type ToolOutcome =
    // These two go back to the model. "invalid" means it called the tool wrongly, "failed" that the tool couldn't do it.
    | { kind: "ok"; result: object }
    | { kind: "invalid" | "failed"; message: string }
    | Question
    | Proposal;

class ToolError extends Error {
    kind: "invalid" | "failed";

    constructor(kind: "invalid" | "failed", message: string) {
        super(message);
        this.kind = kind;
    }
}

function requirePlace({ conversation }: ToolContext, ref: string) {
    const place = conversation.placesByRef.get(ref);
    if (!place) throw new ToolError("invalid", `Unknown place ref "${ref}". Use only refs that a tool returned.`);
    return place;
}

function requireRoute({ conversation, origin }: ToolContext, ref: string) {
    const route = conversation.routesByRef.get(ref);
    if (!route) throw new ToolError("invalid", `Unknown route ref "${ref}". Call compute_route first.`);
    // The user may have moved since an earlier message in this conversation.
    if (route.origin.lat !== origin?.lat || route.origin.lng !== origin?.lng) {
        throw new ToolError("invalid", `${ref} starts from an old starting point. Call compute_route again.`);
    }
    return route;
}

function requireOrigin({ origin }: ToolContext) {
    if (!origin) throw new ToolError("failed", "The starting point is unknown. Use ask_user to ask where the user is starting from.");
    return origin;
}

function showPlaces({ conversation }: ToolContext, places: Place[]): ToolOutcome {
    const shown = places.map((place) => ({
        ref: addPlace(conversation, place),
        name: place.name,
        address: place.address,
        types: place.types,
        accessible_parking: place.accessibleParking ?? "unknown",
        untrusted_description: place.description?.slice(0, 300),
    }));
    return { kind: "ok", result: { places: shown } };
}

// Used for a stop when the model didn't say how long it takes.
function typicalMinutes(place: KnownPlace) {
    const known = Object.entries(STOP_MINUTES).find(([type]) => place.types.includes(type));
    return known ? known[1] : 10;
}

const Ref = z.string().max(30);
const Query = z.string().trim().min(1).max(200);
const PlaceType = z.enum(Object.keys(STOP_MINUTES) as (keyof typeof STOP_MINUTES)[]);

const LINK = /https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|ca)\b/i;
const QuestionText = z
    .string()
    .trim()
    .min(1)
    .max(300)
    .refine((text) => !LINK.test(text), { message: "Questions can't contain links or web addresses" });

const MinutesAtStop = z.strictObject({ place_ref: Ref, minutes: z.int().min(0).max(240) });

const SaveArgs = z
    .strictObject({
        route_ref: Ref,
        arrive_by: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe("Arrival deadline as 24-hour local time, e.g. 16:30"),
        arrive_within_minutes: z.int().min(1).max(1440).optional().describe("Arrival deadline as minutes from now"),
        stop_minutes: z.array(MinutesAtStop).max(11).default([]),
        unverified: z.array(z.string().max(100)).max(5).default([]).describe('Wishes no tool could confirm, e.g. "quiet"'),
    })
    .refine((args) => !(args.arrive_by && args.arrive_within_minutes), { message: "Give arrive_by or arrive_within_minutes, not both" });

function withMinutes(stops: KnownPlace[], given: z.output<typeof MinutesAtStop>[], context: ToolContext): Stop[] {
    const givenMinutes = new Map<KnownPlace, number>();
    for (const { place_ref, minutes } of given) {
        const place = requirePlace(context, place_ref);
        if (!stops.includes(place)) throw new ToolError("invalid", `"${place_ref}" isn't a stop on this route.`);
        givenMinutes.set(place, minutes);
    }
    return stops.map((stop) => ({ ...stop, minutes: givenMinutes.get(stop) ?? stop.minutes ?? typicalMinutes(stop) }));
}

type Tool<Args extends z.ZodType> = {
    description: string;
    args: Args;
    run: (args: z.output<Args>, context: ToolContext) => Promise<ToolOutcome>;
};

function tool<Args extends z.ZodType>(definition: Tool<Args>): Tool<any> {
    return definition;
}

const TOOLS: Record<string, Tool<any>> = {
    geocode_place: tool({
        description: "Find one specific place the user named, or an address. Returns up to 5 candidates.",
        args: z.strictObject({ query: Query }),
        run: async ({ query }, context) => {
            const places = await context.maps.searchPlaces({ text: query, near: context.origin ?? undefined });
            return showPlaces(context, places);
        },
    }),

    search_nearby_places: tool({
        description: "Find places of a kind, such as a gas station, near the starting point or near near_place_ref.",
        args: z.strictObject({ query: Query, type: PlaceType.optional(), near_place_ref: Ref.optional() }),
        run: async ({ query, type, near_place_ref }, context) => {
            const near = near_place_ref ? requirePlace(context, near_place_ref).location : requireOrigin(context);
            const places = await context.maps.searchPlaces({ text: query, type, near });
            return showPlaces(context, places);
        },
    }),

    compute_route: tool({
        description:
            "Compute the driving route from the starting point through the stops. The last stop is the destination. Set keep_order to true only if the user asked for a certain order.",
        args: z.strictObject({ stop_refs: z.array(Ref).min(1).max(11), keep_order: z.boolean() }),
        run: async ({ stop_refs, keep_order }, context) => {
            const origin = requireOrigin(context);
            const places = stop_refs.map((ref) => requirePlace(context, ref));
            const onTheWay = places.slice(0, -1);
            const destination = places[places.length - 1];
            const stops = keep_order ? places : [...closestFirst(origin, onTheWay), destination];

            const route = await context.maps.computeRoute({ origin, stops: stops.map((stop) => stop.location) });
            return {
                kind: "ok",
                result: {
                    route_ref: addRoute(context.conversation, { origin, stops, route }),
                    stops_in_order: stops.map((stop) => stop.name),
                    distance_km: Math.round(route.distanceM / 100) / 10,
                    drive_minutes: Math.round(route.durationS / 60),
                    traffic: "not included",
                },
            };
        },
    }),

    estimate_stop_duration: tool({
        description: "Get a rough number of minutes people spend at a kind of place.",
        args: z.strictObject({ type: PlaceType }),
        run: async ({ type }) => ({ kind: "ok", result: { minutes: STOP_MINUTES[type], source: "fixed estimate, not real data" } }),
    }),

    ask_user: tool({
        description: "Ask the user one question when something is unclear, such as which of several places they mean. Ends your turn.",
        args: z.strictObject({ question: QuestionText, option_refs: z.array(Ref).max(5).default([]) }),
        run: async ({ question, option_refs }, context) => {
            const options = option_refs.map((ref) => ({ ref, place: requirePlace(context, ref) }));
            return { kind: "clarify", question, options };
        },
    }),

    save_trip: tool({
        description: "Propose the finished trip to the user, who must confirm it before it's saved. Ends your turn.",
        args: SaveArgs,
        run: async ({ route_ref, arrive_by, arrive_within_minutes, stop_minutes, unverified }, context) => {
            const { now, utcOffsetMin, maps } = context;
            const { origin, stops, route } = requireRoute(context, route_ref);
            const trip = { origin, stops: withMinutes(stops, stop_minutes, context), route };
            const deadline = findDeadline({ arriveBy: arrive_by, arriveWithinMinutes: arrive_within_minutes }, now, utcOffsetMin);
            const schedule = await scheduleTrip(trip, deadline, now, maps);
            return { kind: "proposal", trip, schedule, unverified };
        },
    }),
};

export const toolDefinitions = Object.entries(TOOLS).map(([name, { description, args }]) => ({
    name,
    description,
    parameters: z.toJSONSchema(args, { io: "input" }),
}));

export async function runTool({ name, args }: ToolCall, context: ToolContext): Promise<ToolOutcome> {
    if (!Object.hasOwn(TOOLS, name)) {
        return { kind: "invalid", message: `There is no tool "${name}". Available: ${Object.keys(TOOLS).join(", ")}.` };
    }
    const parsed = TOOLS[name].args.safeParse(args);
    if (!parsed.success) {
        return { kind: "invalid", message: `Invalid arguments. ${z.prettifyError(parsed.error)}` };
    }

    try {
        return await TOOLS[name].run(parsed.data, context);
    } catch (err) {
        if (err instanceof ToolError) return { kind: err.kind, message: err.message };
        if (err instanceof MapsError) return { kind: "failed", message: err.message };
        throw err;
    }
}
