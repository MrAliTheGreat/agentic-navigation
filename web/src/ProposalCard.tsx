import type { Proposal } from "./api";
import { deadlineText, distanceText, durationText, timeText } from "./format";

type Props = { proposal: Proposal; confirmLabel: string; busy: boolean; onConfirm: () => void; onAsk: (message: string) => void };

export function ProposalCard({ proposal, confirmLabel, busy, onConfirm, onAsk }: Props) {
    const { trip, unverified, simulated } = proposal;
    const { arrival, deadline, minutesLate, alternatives } = proposal.schedule;
    const destinationIndex = trip.stops.length - 1;

    return (
        <div className="card">
            <ol className="stops">
                {trip.stops.map((stop, index) => (
                    <li key={index}>
                        {stop.name}
                        <span className="note">{index === destinationIndex ? " (destination)" : `, about ${stop.minutes} min`}</span>
                    </li>
                ))}
            </ol>
            <p className="route-summary">
                <strong>Arrive around {timeText(arrival)}</strong>
            </p>
            {deadline && <p className={minutesLate > 0 ? "error" : "good"}>{deadlineText(deadline, minutesLate * 60)}</p>}

            {alternatives.length > 0 && (
                <ul className="places">
                    {alternatives.map((option) => (
                        <li key={option.without}>
                            <button type="button" disabled={busy} onClick={() => onAsk(`Leave out ${option.without}`)}>
                                <strong>Leave out {option.without}</strong>
                                <span>
                                    Arrive around {timeText(option.arrival)},{" "}
                                    {option.minutesLate === 0 ? "in time" : `still ${durationText(option.minutesLate * 60)} late`}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            {unverified.length > 0 && <p>Couldn't confirm: {unverified.join(", ")}. Please check this yourself.</p>}
            <p className="note">
                {durationText(trip.durationS)} of driving, {distanceText(trip.distanceM)}, without live traffic. Times at stops are
                estimates.
            </p>
            {simulated && <p className="note">Simulated places and route, not real data.</p>}

            <button type="button" disabled={busy} onClick={onConfirm}>
                {confirmLabel}
            </button>
        </div>
    );
}
