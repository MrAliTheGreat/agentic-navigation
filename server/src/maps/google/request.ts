import { MapsError } from "../provider";

const TIMEOUT_MS = 5_000;
const MAX_ATTEMPTS = 2;

export type GoogleClient = {
    projectId: string;
    getAccessToken: () => Promise<string>;
    fetch?: typeof fetch;
    countCall?: () => void;
};

type Attempt = { json: unknown } | { error: MapsError; retryable: boolean };

async function googleErrorMessage(response: Response) {
    try {
        const body = (await response.json()) as { error?: { message?: unknown } };
        if (typeof body.error?.message === "string") return body.error.message.slice(0, 200);
    } catch {}
    return "no details";
}

async function postOnce(client: GoogleClient, url: string, fieldMask: string, body: unknown): Promise<Attempt> {
    client.countCall?.();
    const token = await client.getAccessToken();
    let response: Response;
    try {
        response = await (client.fetch ?? fetch)(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
                "X-Goog-User-Project": client.projectId,
                "X-Goog-FieldMask": fieldMask,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (err) {
        if ((err as Error).name === "TimeoutError") {
            return { error: new MapsError("timeout", "Google Maps didn't answer within 5 seconds."), retryable: true };
        }
        return { error: new MapsError("unavailable", "Couldn't reach Google Maps."), retryable: true };
    }

    if (!response.ok) {
        const message = await googleErrorMessage(response);
        return { error: new MapsError("unavailable", `Google Maps returned ${response.status}: ${message}`), retryable: response.status >= 500 };
    }
    try {
        return { json: await response.json() };
    } catch {
        return { error: new MapsError("bad_response", "Google Maps returned a response that isn't JSON."), retryable: false };
    }
}

export async function postGoogle(client: GoogleClient, url: string, fieldMask: string, body: unknown) {
    let lastError: MapsError | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const result = await postOnce(client, url, fieldMask, body);
        if ("json" in result) return result.json;
        lastError = result.error;
        if (!result.retryable) break;
    }
    throw lastError;
}
