import { deadlineText, timeText } from "./format";
import { arrivalTime } from "./navigation";
import type { useCurrentTrip } from "./useCurrentTrip";

type Props = { current: ReturnType<typeof useCurrentTrip>; onEnd: () => void };

export function CurrentTripSection({ current, onEnd }: Props) {
    const { trip, progress, navigating, arrived, problem } = current;
    if (!trip) return null;

    const arrival = arrivalTime(trip, progress, new Date());
    const secondsLate = trip.deadline ? (arrival.getTime() - new Date(trip.deadline).getTime()) / 1000 : 0;

    return (
        <section>
            <h2>Current trip</h2>
            <div className="card">
                <ol className="stops">
                    {trip.stops.map((stop, index) => (
                        <li key={index} className={index < progress.nextStop ? "visited" : ""}>
                            {stop.name}
                            {navigating && index === progress.nextStop && <span className="note"> (next)</span>}
                        </li>
                    ))}
                </ol>

                {arrived && <p className="good">You have arrived.</p>}
                {!arrived && (
                    <>
                        <p>
                            Arrive around <strong>{timeText(arrival)}</strong>
                            {!navigating && " if you leave now"}
                        </p>
                        {trip.deadline && <p className={secondsLate > 0 ? "error" : "good"}>{deadlineText(trip.deadline, secondsLate)}</p>}
                        <button type="button" onClick={navigating ? current.pauseNavigating : current.startNavigating}>
                            {navigating ? "Pause navigation" : "Start navigation"}
                        </button>
                    </>
                )}
                {problem && <p className="error">{problem}</p>}
                <button type="button" className="link" onClick={onEnd}>
                    End trip
                </button>
            </div>
        </section>
    );
}
