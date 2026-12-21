import { type SubmitEvent, useState } from "react";
import type { LatLng, Place } from "../../server/src/maps/provider";
import { api, useAction } from "./api";

type Props = { label: string; near?: LatLng; initialText?: string; onPick: (place: Place) => void };

type SearchResult = { places: Place[]; simulated: boolean };

type PlaceListProps<T> = { places: T[]; disabled?: boolean; onPick: (place: T) => void };

export function PlaceList<T extends { name: string; address: string | null }>({ places, disabled, onPick }: PlaceListProps<T>) {
    return (
        <ul className="places">
            {places.map((place, index) => (
                <li key={index}>
                    <button type="button" disabled={disabled} onClick={() => onPick(place)}>
                        <strong>{place.name}</strong>
                        <span>{place.address}</span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

export function PlaceSearch({ label, near, initialText = "", onPick }: Props) {
    const [text, setText] = useState(initialText);
    const [result, setResult] = useState<SearchResult | null>(null);
    const { busy, error, run } = useAction();

    function search(event: SubmitEvent) {
        event.preventDefault();
        setResult(null);
        run(async () => {
            const query = new URLSearchParams({ text, ...(near && { lat: String(near.lat), lng: String(near.lng) }) });
            setResult(await api<SearchResult>("GET", `/places/search?${query}`));
        });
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
            {result?.simulated && <p className="note">Simulated places, not real data.</p>}
            {result && <PlaceList places={result.places} onPick={pick} />}
        </div>
    );
}
