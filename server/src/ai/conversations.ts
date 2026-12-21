import { randomUUID } from "node:crypto";
import type { LatLng, Place, Route } from "../maps/provider";
import type { ModelMessage } from "./model";

const KEEP_MS = 30 * 60 * 1000;

// minutes is set for the stops of a trip the user is already on.
export type KnownPlace = Place & { minutes?: number };

export type FoundRoute = { origin: LatLng; stops: KnownPlace[]; route: Route };

export type Conversation = {
    id: string;
    userId: string;
    messages: ModelMessage[];
    places: KnownPlace[];
    routes: FoundRoute[];
    lastUsedAt: number;
};

export function newConversation(userId: string): Conversation {
    return { id: randomUUID(), userId, messages: [], places: [], routes: [], lastUsedAt: Date.now() };
}

export function addPlace({ places }: Conversation, place: KnownPlace) {
    let index = places.findIndex((known) => known.id === place.id);
    if (index === -1) index = places.push(place) - 1;
    return `place:p${index + 1}`;
}

export function addRoute({ routes }: Conversation, route: FoundRoute) {
    return `route:r${routes.push(route)}`;
}

export function findPlace({ places }: Conversation, ref: string) {
    return places.find((_, index) => ref === `place:p${index + 1}`);
}

export function findRoute({ routes }: Conversation, ref: string) {
    return routes.find((_, index) => ref === `route:r${index + 1}`);
}

export function createConversationStore() {
    const conversations = new Map<string, Conversation>();

    function dropExpired() {
        for (const [id, { lastUsedAt }] of conversations) {
            if (Date.now() - lastUsedAt > KEEP_MS) conversations.delete(id);
        }
    }

    return {
        start(userId: string) {
            dropExpired();
            const conversation = newConversation(userId);
            conversations.set(conversation.id, conversation);
            return conversation;
        },
        find(id: string, userId: string) {
            dropExpired();
            const conversation = conversations.get(id);
            if (conversation?.userId !== userId) return null;
            conversation.lastUsedAt = Date.now();
            return conversation;
        },
    };
}
