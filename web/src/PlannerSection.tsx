import { type KeyboardEvent, type SubmitEvent, useEffect, useEffectEvent, useState } from "react";
import { type Option, type Origin, type PlanReply, type Proposal, askPlanner, confirmTrip, startingAt, useAction } from "./api";
import { PlaceList, PlaceSearch } from "./PlaceSearch";
import { ProposalCard } from "./ProposalCard";
import type { CurrentTrip } from "./useCurrentTrip";

type Props = {
    origin: Origin | null;
    onOriginChange: (origin: Origin) => void;
    currentTrip: CurrentTrip | null;
    visitedStops: number;
    reply: PlanReply | null;
    onReply: (reply: PlanReply | null) => void;
    onFallback: (text: string) => void;
    onConfirmed: (trip: CurrentTrip) => void;
};

export function PlannerSection({
    origin,
    onOriginChange,
    currentTrip,
    visitedStops,
    reply,
    onReply,
    onFallback,
    onConfirmed,
}: Props) {
    const [text, setText] = useState("");
    // What goes into the manual search if the AI fails.
    const [searchText, setSearchText] = useState("");
    const [askedWithoutStart, setAskedWithoutStart] = useState(false);
    const { busy, error, run } = useAction();

    const needsStart = askedWithoutStart && reply?.kind === "clarify" && reply.options.length === 0;
    const canContinue = needsStart && origin !== null && !busy;

    function ask(message: string, newSearchText = searchText) {
        setSearchText(newSearchText);
        setAskedWithoutStart(!origin);
        run(async () => {
            const change = currentTrip && { tripId: currentTrip.id, visitedStops };
            const answer = await askPlanner({ message, origin, conversationId: reply?.conversationId, ...change });
            onReply(answer);
            if (answer.kind === "fallback") onFallback(newSearchText);
            else setText("");
        });
    }

    const continuePlanning = useEffectEvent(() => ask("My starting point is set now. Plan the trip I asked for."));
    useEffect(() => {
        if (canContinue) continuePlanning();
    }, [canContinue]);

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

    function confirm(proposal: Proposal) {
        run(async () => {
            const { trip } = await confirmTrip(proposal.trip.id);
            onConfirmed({ ...trip, path: proposal.path });
        });
    }

    let label = currentTrip ? "What do you want to change?" : "Where to, and what do you need on the way?";
    if (reply?.kind === "clarify") label = reply.options.length > 0 ? "Or type your answer" : "Your answer";

    const startOver = reply && !busy && (
        <button type="button" className="link" onClick={() => onReply(null)}>
            Start over
        </button>
    );

    return (
        <section>
            <h2>{currentTrip ? "Change this trip with AI" : "Plan with AI"}</h2>
            {reply?.kind === "clarify" && (
                <>
                    <p className="ai-question">{reply.question}</p>
                    {reply.simulated && reply.options.length > 0 && <p className="note">Simulated places, not real data.</p>}
                    <PlaceList places={reply.options} disabled={busy} onPick={choose} />
                </>
            )}
            {reply?.kind === "proposal" && (
                <ProposalCard
                    proposal={reply}
                    confirmLabel={currentTrip ? "Confirm change" : "Confirm trip"}
                    busy={busy}
                    onConfirm={() => confirm(reply)}
                    onAsk={(message) => ask(message, message)}
                />
            )}
            {reply?.kind === "fallback" && (
                <p className="error">
                    The AI planner isn't available right now. Your text is in the search below, so you can still plan it yourself.
                </p>
            )}

            {needsStart && !origin ? (
                <>
                    <PlaceSearch label="Enter your starting point" onPick={(place) => onOriginChange(startingAt(place))} />
                    {startOver}
                </>
            ) : (
                <form className="chat" onSubmit={send}>
                    <label>
                        {label}
                        <textarea
                            value={text}
                            onChange={(event) => setText(event.target.value)}
                            onKeyDown={sendOnEnter}
                            rows={3}
                            maxLength={500}
                            placeholder={
                                currentTrip
                                    ? "Add a pharmacy after the gas station, but keep my arrival deadline"
                                    : "Take me to the Avalon Mall, stop for gas, and be there by 4:30 pm"
                            }
                        />
                    </label>
                    <button disabled={busy || !text.trim()}>{busy ? "Planning…" : "Send"}</button>
                    {startOver}
                </form>
            )}
            {error && <p className="error">{error}</p>}
        </section>
    );
}
