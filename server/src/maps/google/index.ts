import { GoogleAuth } from "google-auth-library";
import { MapsError, type MapsProvider } from "../provider";
import { searchGooglePlaces } from "./places";
import { computeGoogleRoute } from "./routes";
import type { GoogleClient } from "./request";

export type GoogleMapsOptions = {
    projectId: string;
    dailyLimit: number;
    getAccessToken?: () => Promise<string>;
    fetch?: typeof fetch;
};

function adcAccessToken() {
    const auth = new GoogleAuth({ scopes: "https://www.googleapis.com/auth/cloud-platform" });
    return async () => {
        let token: string | null | undefined;
        try {
            token = await auth.getAccessToken();
        } catch (err) {
            console.error("Google sign-in failed:", (err as Error).message);
        }
        if (!token) {
            throw new MapsError("unavailable", "Google sign-in failed. Run `gcloud auth application-default login`.");
        }
        return token;
    };
}

export function dailyCallLimit(limit: number) {
    let day = "";
    let count = 0;
    return () => {
        const today = new Date().toISOString().slice(0, 10);
        if (today !== day) {
            day = today;
            count = 0;
        }
        if (count >= limit) {
            throw new MapsError("unavailable", "Today's Google Maps call limit is used up. It resets at midnight UTC.");
        }
        count++;
    };
}

export function createGoogleMapsProvider(options: GoogleMapsOptions): MapsProvider {
    const client: GoogleClient = {
        projectId: options.projectId,
        getAccessToken: options.getAccessToken ?? adcAccessToken(),
        fetch: options.fetch,
        countCall: dailyCallLimit(options.dailyLimit),
    };
    return {
        simulated: false,
        searchPlaces: (input) => searchGooglePlaces(client, input),
        computeRoute: (input) => computeGoogleRoute(client, input),
    };
}
