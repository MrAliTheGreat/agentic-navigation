import { randomUUID } from "node:crypto";
import type { LatLng, Place, Route } from "../maps/provider";
import type { ModelMessage } from "./model";

const KEEP_MS = 30 * 60 * 1000;
const MAX_CONVERSATIONS = 1_000;

export type FoundRoute = { origin: LatLng; stopRefs: string[]; route: Route };

export function createEvidence() {
    const places = new Map<string, Place>();
    const routes = new Map<string, FoundRoute>();

    return {
        addPlace(place: Place) {
            for (const [ref, known] of places) {
                if (known.id === place.id) return ref;
            }
            const ref = `place:p${places.size + 1}`;
            places.set(ref, place);
            return ref;
        },
        addRoute(route: FoundRoute) {
            const ref = `route:r${routes.size + 1}`;
            routes.set(ref, route);
            return ref;
        },
        getPlace: (ref: string) => places.get(ref),
        getRoute: (ref: string) => routes.get(ref),
    };
}

export type Conversation = {
    id: string;
    userId: string;
    messages: ModelMessage[];
    evidence: ReturnType<typeof createEvidence>;
    lastUsedAt: number;
};

export function createConversationStore() {
    const conversations = new Map<string, Conversation>();

    function markUsed(conversation: Conversation) {
        conversation.lastUsedAt = Date.now();
        conversations.delete(conversation.id);
        conversations.set(conversation.id, conversation);
    }

    function cleanUp() {
        for (const [id, conversation] of conversations) {
            const expired = Date.now() - conversation.lastUsedAt > KEEP_MS;
            if (!expired && conversations.size <= MAX_CONVERSATIONS) break;
            conversations.delete(id);
        }
    }

    return {
        start(userId: string) {
            const conversation = { id: randomUUID(), userId, messages: [], evidence: createEvidence(), lastUsedAt: 0 };
            markUsed(conversation);
            cleanUp();
            return conversation as Conversation;
        },
        find(id: string, userId: string) {
            cleanUp();
            const conversation = conversations.get(id);
            if (!conversation || conversation.userId !== userId) return null;
            markUsed(conversation);
            return conversation;
        },
    };
}
