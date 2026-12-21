import { type KeyboardEvent, type SubmitEvent, useState } from "react";
import { api, useAction } from "./api";
import { PlaceList } from "./PlaceSearch";
import { type Proposal, ProposalCard } from "./ProposalCard";
import type { Origin } from "./StartingPoint";

// A real place the server found. The AI knows it by its ref.
type Option = { ref: string; name: string; address: string | null };

export type PlanReply = { conversationId: string; simulated: boolean } & (
    | { kind: "clarify"; question: string; options: Option[] }
    | Proposal
    | { kind: "fallback" }
);

type Props = {
    origin: Origin | null;
    // The AI's latest answer. App keeps it, because the map shows a proposal too.
    reply: PlanReply | null;
    onReply: (reply: PlanReply | null) => void;
    onFallback: (text: string) => void;
    onSaved: () => void;
};

export function PlannerSection({ origin, reply, onReply, onFallback, onSaved }: Props) {
    const [text, setText] = useState("");
    const { busy, error, run } = useAction();

    // searchText is what goes into the manual search if the AI fails.
    function ask(message: string, searchText: string) {
        run(async () => {
            const answer = await api<PlanReply>("POST", "/plan", {
                message,
                origin,
                utcOffsetMin: -new Date().getTimezoneOffset(),
                conversationId: reply?.conversationId,
            });
            onReply(answer);
            if (answer.kind === "fallback") onFallback(searchText);
            else setText("");
        });
    }

    function send(event: SubmitEvent) {
        event.preventDefault();
        if (text.trim() && !busy) ask(text, text);
    }

    function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
        if (event.key !== "Enter" || event.shiftKey) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
    }

    function choose({ ref, name, address }: Option) {
        ask(`${name}, ${address ?? "no address"} (${ref})`, name);
    }

    function confirm(proposal: Proposal & PlanReply) {
        run(async () => {
            const { id } = proposal.trip;
            const { trip } = await api<{ trip: Proposal["trip"] }>("POST", `/trips/${id}/confirm`, undefined, { "Idempotency-Key": `confirm-${id}` });
            onReply({ ...proposal, trip });
            onSaved();
        });
    }

    let label = "Where to, and what do you need on the way?";
    if (reply?.kind === "clarify") label = reply.options.length > 0 ? "Or type your answer" : "Your answer";

    return (
        <section>
            <h2>Plan with AI</h2>
            {reply?.kind === "clarify" && (
                <>
                    <p className="ai-question">{reply.question}</p>
                    {reply.simulated && reply.options.length > 0 && <p className="note">Simulated places, not real data.</p>}
                    <PlaceList places={reply.options} disabled={busy} onPick={choose} />
                    {!origin && <p className="note">Set your starting point above, then send your request again.</p>}
                </>
            )}
            {reply?.kind === "proposal" && (
                <ProposalCard proposal={reply} busy={busy} onConfirm={() => confirm(reply)} onAsk={(message) => ask(message, message)} />
            )}
            {reply?.kind === "fallback" && (
                <p className="error">The AI planner isn't available right now. Your text is in the search below, so you can still plan it yourself.</p>
            )}

            <form className="chat" onSubmit={send}>
                <label>
                    {label}
                    <textarea
                        value={text}
                        onChange={(event) => setText(event.target.value)}
                        onKeyDown={sendOnEnter}
                        rows={3}
                        maxLength={500}
                        placeholder="Take me to the Avalon Mall, stop for gas, and be there by 4:30 pm"
                    />
                </label>
                <button disabled={busy || !text.trim()}>{busy ? "Planning…" : "Send"}</button>
                {reply && !busy && (
                    <button type="button" className="link" onClick={() => onReply(null)}>
                        Start over
                    </button>
                )}
            </form>
            {error && <p className="error">{error}</p>}
        </section>
    );
}
