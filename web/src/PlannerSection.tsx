import { type SubmitEvent, useState } from "react";
import { api, useAction } from "./api";
import type { Origin } from "./StartingPoint";

type PlanReply = { conversationId: string } & (
    | { kind: "clarify"; question: string }
    | { kind: "proposal"; trip: { stops: { name: string }[] } }
    | { kind: "fallback" }
);

type Props = { origin: Origin | null; onFallback: (text: string) => void };

export function PlannerSection({ origin, onFallback }: Props) {
    const [text, setText] = useState("");
    const [reply, setReply] = useState<PlanReply | null>(null);
    const { busy, error, run } = useAction();

    function send(event: SubmitEvent) {
        event.preventDefault();
        run(async () => {
            const answer = await api<PlanReply>("POST", "/plan", {
                message: text,
                origin,
                utcOffsetMin: -new Date().getTimezoneOffset(),
                conversationId: reply?.conversationId,
            });
            setReply(answer);
            if (answer.kind === "fallback") onFallback(text);
            else setText("");
        });
    }

    return (
        <section>
            <h2>Plan with AI</h2>
            {reply?.kind === "clarify" && (
                <>
                    <p className="ai-question">{reply.question}</p>
                    {!origin && <p className="note">Set your starting point above, then send your request again.</p>}
                </>
            )}
            {reply?.kind === "proposal" && <p>{reply.trip.stops.map((stop) => stop.name).join(" → ")}</p>}
            {reply?.kind === "fallback" && (
                <p className="error">The AI planner isn't available right now. Your text is in the search below, so you can still plan it yourself.</p>
            )}

            <form className="chat" onSubmit={send}>
                <label>
                    {reply?.kind === "clarify" ? "Your answer" : "Where to, and what do you need on the way?"}
                    <textarea
                        value={text}
                        onChange={(event) => setText(event.target.value)}
                        rows={3}
                        maxLength={500}
                        placeholder="Take me to the Avalon Mall, stop for gas, and be there by 4:30 pm"
                    />
                </label>
                <button disabled={busy || !text.trim()}>{busy ? "Planning…" : "Send"}</button>
                {reply && !busy && (
                    <button type="button" className="link" onClick={() => setReply(null)}>
                        Start over
                    </button>
                )}
            </form>
            {error && <p className="error">{error}</p>}
        </section>
    );
}
