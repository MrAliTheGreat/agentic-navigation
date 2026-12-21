import type { LatLng } from "../../server/src/maps/provider";
import { durationText, timeText } from "./format";
import { arrivalTime } from "./navigation";
import type { useDriving } from "./useDriving";

export type CurrentTrip = {
    id: string;
    stops: { name: string; location: LatLng; minutes?: number }[];
    path: LatLng[];
    driveS: number;
    deadline: string | null;
};

type Props = { trip: CurrentTrip; drive: ReturnType<typeof useDriving>; onEnd: () => void };

export function CurrentTripSection({ trip, drive, onEnd }: Props) {
    const { driving, arrived, progress, problem } = drive;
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
                            {driving && index === progress.nextStop && <span className="note"> (next)</span>}
                        </li>
                    ))}
                </ol>

                {arrived ? (
                    <p className="good">You have arrived.</p>
                ) : (
                    <>
                        <p>
                            Arrive around <strong>{timeText(arrival)}</strong>
                            {!driving && " if you leave now"}
                        </p>
                        {trip.deadline && secondsLate <= 0 && <p className="good">In time for your {timeText(trip.deadline)} deadline.</p>}
                        {trip.deadline && secondsLate > 0 && (
                            <p className="error">
                                {durationText(secondsLate)} too late for your {timeText(trip.deadline)} deadline.
                            </p>
                        )}
                        <button type="button" onClick={driving ? drive.stop : drive.start}>
                            {driving ? "Pause navigation" : "Start navigation"}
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
