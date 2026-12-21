import { useEffect, useRef, useState } from "react";
import type { LatLng } from "../../server/src/maps/provider";
import { PlaceSearch } from "./PlaceSearch";

export type Origin = { label: string; location: LatLng };

type Props = { origin: Origin | null; onChange: (origin: Origin) => void };

function problemText(error: GeolocationPositionError) {
    if (error.code === error.PERMISSION_DENIED) return "Location access is off, so enter where you're starting from.";
    if (error.code === error.TIMEOUT) return "Finding your location took too long. Try again, or enter it.";
    return "Your location isn't available right now. Try again, or enter it.";
}

export function StartingPoint({ origin, onChange }: Props) {
    const [status, setStatus] = useState<"locating" | "typing" | "done">("locating");
    const [problem, setProblem] = useState<string | null>(null);
    const waiting = useRef(false);

    function locate() {
        setStatus("locating");
        setProblem(null);
        waiting.current = true;
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                if (!waiting.current) return;
                waiting.current = false;
                onChange({ label: "Current location", location: { lat: coords.latitude, lng: coords.longitude } });
                setStatus("done");
            },
            (error) => {
                if (!waiting.current) return;
                waiting.current = false;
                setProblem(problemText(error));
                setStatus("typing");
            },
            { timeout: 10_000, maximumAge: 60_000 },
        );
    }

    function startTyping() {
        waiting.current = false;
        setStatus("typing");
    }

    useEffect(locate, []);

    return (
        <section>
            <h2>Starting point</h2>
            {status === "locating" && <p>Finding your location…</p>}
            {status === "done" && origin && <p>{origin.label}</p>}
            {status !== "typing" && (
                <button type="button" className="link" onClick={startTyping}>
                    Enter a starting point
                </button>
            )}
            {status === "typing" && (
                <>
                    {problem && <p className="error">{problem}</p>}
                    <PlaceSearch
                        label="Enter your starting point"
                        near={origin?.location}
                        onPick={(place) => {
                            onChange({ label: place.name, location: place.location });
                            setStatus("done");
                        }}
                    />
                    <button type="button" className="link" onClick={locate}>
                        Use my current location
                    </button>
                </>
            )}
        </section>
    );
}
