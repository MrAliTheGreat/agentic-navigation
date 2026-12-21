import type { LatLng } from "../../server/src/maps/provider";
import { timeText } from "./format";

export type CurrentTrip = {
    id: string;
    stops: { name: string; location: LatLng }[];
    path: LatLng[];
    arrival: string | Date;
    deadline: string | null;
};

export function CurrentTripSection({ trip, onEnd }: { trip: CurrentTrip; onEnd: () => void }) {
    return (
        <section>
            <h2>Current trip</h2>
            <div className="card">
                <ol className="stops">
                    {trip.stops.map((stop, index) => (
                        <li key={index}>{stop.name}</li>
                    ))}
                </ol>
                <p>
                    Arrive around <strong>{timeText(trip.arrival)}</strong>
                    {trip.deadline && `, deadline ${timeText(trip.deadline)}`}
                </p>
                <button type="button" className="link" onClick={onEnd}>
                    End trip
                </button>
            </div>
        </section>
    );
}
