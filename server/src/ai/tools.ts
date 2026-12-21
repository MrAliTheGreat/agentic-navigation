import { z } from "zod";
import { type LatLng, MapsError, type MapsProvider, type Place } from "../maps/provider";
import type { Conversation } from "./conversations";
import type { ToolCall, ToolDefinition } from "./model";

// Rough minutes spent at each kind of place. Fixed guesses, not real data, and labelled that way wherever they're shown.
const STOP_MINUTES = {
    gas_station: 5,
    electric_vehicle_charging_station: 30,
    pharmacy: 10,
    cafe: 15,
    coffee_shop: 10,
    restaurant: 45,
    grocery_store: 25,
    supermarket: 30,
    convenience_store: 5,
    shopping_mall: 45,
    bank: 10,
    post_office: 10,
};
const PlaceType = z.enum(Object.keys(STOP_MINUTES) as (keyof typeof STOP_MINUTES)[]);

export type ToolContext = {
    maps: MapsProvider;
    evidence: Conversation["evidence"];
    origin: LatLng | null;
};

export type SaveRequest = z.output<typeof SaveArgs>;

export type ToolOutcome =
    | { kind: "ok"; result: unknown }
    // The model called the tool wrongly. The message tells it what to fix.
    | { kind: "invalid"; message: string }
    // The call was fine, but the tool couldn't do it, for example because the maps service is down.
    | { kind: "failed"; message: string }
    // These two end the model's turn: a question for the user, or a finished plan to check.
    | { kind: "ask"; question: string; options: { ref: string; place: Place }[] }
    | { kind: "save"; request: SaveRequest };

class InvalidCall extends Error {}
class ToolFailure extends Error {}

function findPlace(context: ToolContext, ref: string) {
    const place = context.evidence.getPlace(ref);
    if (!place) throw new InvalidCall(`Unknown place ref "${ref}". Use only refs that a tool returned.`);
    return place;
}

function findRoute(context: ToolContext, ref: string) {
    const route = context.evidence.getRoute(ref);
    if (!route) throw new InvalidCall(`Unknown route ref "${ref}". Call compute_route first.`);
    return route;
}

function requireOrigin(context: ToolContext) {
    if (!context.origin) throw new ToolFailure("The starting point is unknown. Use ask_user to ask where the user is starting from.");
    return context.origin;
}

function showPlaces(context: ToolContext, places: Place[]): ToolOutcome {
    const shown = places.map((place) => ({
        ref: context.evidence.addPlace(place),
        name: place.name,
        address: place.address,
        types: place.types,
        accessible_parking: place.accessibleParking ?? "unknown",
        untrusted_description: place.description?.slice(0, 300),
    }));
    return { kind: "ok", result: { places: shown } };
}

const Ref = z.string().max(30);

const SaveArgs = z
    .strictObject({
        route_ref: Ref,
        arrive_by: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe("Arrival deadline as 24-hour local time, e.g. 16:30"),
        arrive_within_minutes: z.int().min(1).max(1440).optional().describe("Arrival deadline as minutes from now"),
        stop_minutes: z.array(z.strictObject({ place_ref: Ref, minutes: z.int().min(0).max(240) })).max(11).default([]),
        unverified: z.array(z.string().max(100)).max(5).default([]).describe('Wishes no tool could confirm, e.g. "quiet"'),
    })
    .refine((args) => !(args.arrive_by && args.arrive_within_minutes), { message: "Give arrive_by or arrive_within_minutes, not both" });

function tool<T extends z.ZodType>(definition: {
    description: string;
    args: T;
    run: (args: z.output<T>, context: ToolContext) => Promise<ToolOutcome>;
}) {
    return definition as { description: string; args: z.ZodType; run: (args: any, context: ToolContext) => Promise<ToolOutcome> };
}

// The allow-list. Nothing here takes SQL, a URL or coordinates, so the model has no way to ask for them.
const TOOLS = {
    geocode_place: tool({
        description: "Find one specific place the user named, or an address. Returns up to 5 candidates.",
        args: z.strictObject({ query: z.string().trim().min(1).max(200) }),
        run: async ({ query }, context) =>
            showPlaces(context, await context.maps.searchPlaces({ text: query, near: context.origin ?? undefined })),
    }),

    search_nearby_places: tool({
        description:
            "Find places of a kind, such as a gas station. Searches near the starting point, or near near_place_ref, or along along_route_ref.",
        args: z.strictObject({
            query: z.string().trim().min(1).max(200),
            type: PlaceType.optional(),
            near_place_ref: Ref.optional(),
            along_route_ref: Ref.optional(),
        }),
        run: async ({ query, type, near_place_ref, along_route_ref }, context) => {
            const alongPath = along_route_ref ? findRoute(context, along_route_ref).route.path : undefined;
            const near = near_place_ref ? findPlace(context, near_place_ref).location : alongPath ? undefined : requireOrigin(context);
            return showPlaces(context, await context.maps.searchPlaces({ text: query, type, near, alongPath }));
        },
    }),

    compute_route: tool({
        description:
            "Compute the driving route from the starting point through the stops. The last stop is the destination. Set keep_order to true only if the user asked for a certain order.",
        args: z.strictObject({ stop_refs: z.array(Ref).min(1).max(11), keep_order: z.boolean() }),
        run: async ({ stop_refs, keep_order }, context) => {
            const origin = requireOrigin(context);
            const locations = stop_refs.map((ref) => findPlace(context, ref).location);
            const route = await context.maps.computeRoute({
                origin,
                destination: locations[locations.length - 1],
                intermediates: locations.slice(0, -1),
                optimizeOrder: !keep_order,
            });
            const stopRefs = [...route.waypointOrder.map((index) => stop_refs[index]), stop_refs[stop_refs.length - 1]];
            const result = {
                route_ref: context.evidence.addRoute({ origin, stopRefs, route }),
                stops_in_order: stopRefs.map((ref) => ({ ref, name: findPlace(context, ref).name })),
                distance_km: Math.round(route.distanceM / 100) / 10,
                drive_minutes: Math.round(route.durationS / 60),
                traffic: "not included",
            };
            return { kind: "ok", result };
        },
    }),

    estimate_stop_duration: tool({
        description: "Get a rough number of minutes people spend at a kind of place.",
        args: z.strictObject({ type: PlaceType }),
        run: async ({ type }) => ({ kind: "ok", result: { minutes: STOP_MINUTES[type], source: "fixed estimate, not real data" } }),
    }),

    ask_user: tool({
        description: "Ask the user one question when something is unclear, such as which of several places they mean. Ends your turn.",
        args: z.strictObject({ question: z.string().trim().min(1).max(300), option_refs: z.array(Ref).max(5).default([]) }),
        run: async ({ question, option_refs }, context) => ({
            kind: "ask",
            question,
            options: option_refs.map((ref) => ({ ref, place: findPlace(context, ref) })),
        }),
    }),

    save_trip: tool({
        description: "Propose the finished trip to the user, who must confirm it before it's saved. Ends your turn.",
        args: SaveArgs,
        run: async (request, context) => {
            const { stopRefs } = findRoute(context, request.route_ref);
            for (const { place_ref } of request.stop_minutes) {
                if (!stopRefs.includes(place_ref)) throw new InvalidCall(`"${place_ref}" isn't a stop on ${request.route_ref}.`);
            }
            return { kind: "save", request };
        },
    }),
};

export const toolDefinitions: ToolDefinition[] = Object.entries(TOOLS).map(([name, { description, args }]) => ({
    name,
    description,
    parameters: z.toJSONSchema(args, { io: "input" }),
}));

// Fixed wording per kind of failure, so the provider's own error text never reaches the model.
function mapsFailureText({ kind }: MapsError) {
    if (kind === "no_route") return "No driving route connects these places.";
    if (kind === "timeout") return "The maps service didn't answer in time.";
    return "The maps service isn't working right now.";
}

export async function runTool(call: ToolCall, context: ToolContext): Promise<ToolOutcome> {
    if (!Object.hasOwn(TOOLS, call.name)) {
        return { kind: "invalid", message: `There is no tool "${call.name}". Available: ${Object.keys(TOOLS).join(", ")}.` };
    }
    const { args, run } = TOOLS[call.name as keyof typeof TOOLS];

    // Models often send null for an optional argument they don't need.
    const given = Object.entries((call.args ?? {}) as object).filter(([, value]) => value !== null);
    const parsed = args.safeParse(Object.fromEntries(given));
    if (!parsed.success) {
        const problems = parsed.error.issues.map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": "));
        return { kind: "invalid", message: `Invalid arguments. ${problems.join("; ")}` };
    }

    try {
        return await run(parsed.data, context);
    } catch (err) {
        if (err instanceof InvalidCall) return { kind: "invalid", message: err.message };
        if (err instanceof ToolFailure) return { kind: "failed", message: err.message };
        if (err instanceof MapsError) return { kind: "failed", message: mapsFailureText(err) };
        throw err;
    }
}
