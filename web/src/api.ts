import { useState } from "react";

export async function api<T>(method: string, path: string, body?: object, headers: Record<string, string> = {}): Promise<T> {
    const res = await fetch(`/api${path}`, {
        method,
        headers: { ...(body && { "Content-Type": "application/json" }), ...headers },
        body: body && JSON.stringify(body),
    }).catch(() => {
        throw new Error("Can't reach the server. Check your connection and try again.");
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error?.message ?? "The server isn't responding. Try again in a moment.");
    return data;
}

export function useAction() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function run(action: () => Promise<void>) {
        setBusy(true);
        setError(null);
        try {
            await action();
        } catch (err) {
            setError((err as Error).message);
        }
        setBusy(false);
    }

    return { busy, error, run };
}
