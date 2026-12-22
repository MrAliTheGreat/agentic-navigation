import { randomUUID } from "node:crypto";
import type { LatLng, Place, Route } from "../maps/provider";
import type { ModelMessage } from "./model";

const KEEP_MS = 30 * 60 * 1000;

// minutes is set for the stops of a trip the user is already on.
export type KnownPlace = Place & { minutes?: number };

type KnownRoute = { origin: LatLng; stops: KnownPlace[]; route: Route };

export type Conversation = {
    id: string;
    userId: string;
    messages: ModelMessage[];
    placesByRef: Map<string, KnownPlace>;
    routesByRef: Map<string, KnownRoute>;
    lastUsedAt: number;
};

export function newConversation(userId: string): Conversation {
    return { id: randomUUID(), userId, messages: [], placesByRef: new Map(), routesByRef: new Map(), lastUsedAt: Date.now() };
}

export function addPlace({ placesByRef }: Conversation, place: KnownPlace) {
    for (const [ref, known] of placesByRef) {
        if (known.id === place.id) return ref;
    }
    const ref = `place:p${placesByRef.size + 1}`;
    placesByRef.set(ref, place);
    return ref;
}

export function addRoute({ routesByRef }: Conversation, route: KnownRoute) {
    const ref = `route:r${routesByRef.size + 1}`;
    routesByRef.set(ref, route);
    return ref;
}

export function createConversationStore() {
    const conversations = new Map<string, Conversation>();

    function dropExpired() {
        for (const [id, { lastUsedAt }] of conversations) {
            if (Date.now() - lastUsedAt > KEEP_MS) conversations.delete(id);
        }
    }

    function findOrStart(id: string | undefined, userId: string) {
        dropExpired();
        const found = id ? conversations.get(id) : undefined;
        if (found?.userId === userId) {
            found.lastUsedAt = Date.now();
            return found;
        }
        const started = newConversation(userId);
        conversations.set(started.id, started);
        return started;
    }

    return { findOrStart };
}
