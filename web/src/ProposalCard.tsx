import type { LatLng } from "../../server/src/maps/provider";
import { distanceText, durationText, timeText } from "./format";

export type Proposal = {
    kind: "proposal";
    simulated: boolean;
    trip: {
        id: string;
        status: "proposed" | "confirmed";
        distanceM: number;
        durationS: number;
        stops: { name: string; location: LatLng; minutes: number }[];
    };
    path: LatLng[];
    schedule: {
        arrival: string;
        deadline: string | null;
        minutesLate: number;
        alternatives: { without: string; arrival: string; minutesLate: number }[];
    };
    unverified: string[];
};

type Props = { proposal: Proposal; busy: boolean; onConfirm: () => void; onAsk: (message: string) => void };

export function ProposalCard({ proposal, busy, onConfirm, onAsk }: Props) {
    const { trip, schedule, unverified, simulated } = proposal;
    const { deadline, minutesLate, alternatives } = schedule;

    return (
        <div className="card">
            <ol className="stops">
                {trip.stops.map((stop, index) => (
                    <li key={index}>
                        {stop.name}
                        <span className="note">{index === trip.stops.length - 1 ? " (destination)" : `, about ${stop.minutes} min`}</span>
                    </li>
                ))}
            </ol>
            <p className="route-summary">
                <strong>Arrive around {timeText(schedule.arrival)}</strong>
            </p>
            {deadline && minutesLate === 0 && <p className="good">In time for your {timeText(deadline)} deadline.</p>}
            {deadline && minutesLate > 0 && (
                <p className="error">
                    {durationText(minutesLate * 60)} too late for your {timeText(deadline)} deadline.
                </p>
            )}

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
                {durationText(trip.durationS)} of driving, {distanceText(trip.distanceM)}, without live traffic. Times at stops are estimates.
            </p>
            {simulated && <p className="note">Simulated places and route, not real data.</p>}

            {trip.status === "confirmed" ? (
                <p className="good">Trip confirmed and saved.</p>
            ) : (
                <button type="button" disabled={busy} onClick={onConfirm}>
                    Confirm trip
                </button>
            )}
        </div>
    );
}
