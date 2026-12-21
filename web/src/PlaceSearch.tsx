import { type SubmitEvent, useState } from "react";
import type { LatLng, Place } from "../../server/src/maps/provider";
import { api } from "./api";

type Props = {
    label: string;
    near?: LatLng;
    onPick: (place: Place) => void;
};

type SearchResult = { places: Place[]; simulated: boolean };

export function PlaceSearch({ label, near, onPick }: Props) {
    const [text, setText] = useState("");
    const [result, setResult] = useState<SearchResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    async function search(event: SubmitEvent) {
        event.preventDefault();
        setBusy(true);
        setError(null);
        setResult(null);
        try {
            const query = new URLSearchParams({ text });
            if (near) {
                query.set("lat", String(near.lat));
                query.set("lng", String(near.lng));
            }
            setResult(await api<SearchResult>("GET", `/places/search?${query}`));
        } catch (err) {
            setError((err as Error).message);
        }
        setBusy(false);
    }

    function pick(place: Place) {
        setText("");
        setResult(null);
        onPick(place);
    }

    return (
        <div>
            <form className="search" onSubmit={search}>
                <label>
                    {label}
                    <input value={text} onChange={(event) => setText(event.target.value)} maxLength={200} placeholder="A place or address" />
                </label>
                <button disabled={busy || !text.trim()}>{busy ? "Searching…" : "Search"}</button>
            </form>

            {error && <p className="error">{error}</p>}
            {result?.places.length === 0 && <p>No places found. Try a fuller name or an address.</p>}
            {result && result.places.length > 0 && (
                <>
                    {result.simulated && <p className="note">Simulated places, not real data.</p>}
                    <ul className="places">
                        {result.places.map((place) => (
                            <li key={place.id}>
                                <button type="button" onClick={() => pick(place)}>
                                    <strong>{place.name}</strong>
                                    <span>{place.address}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </div>
    );
}
