import { useState } from "react";
import { MapView } from "./MapView";
import { type Origin, StartingPoint } from "./StartingPoint";

export function App() {
    const [origin, setOrigin] = useState<Origin | null>(null);

    return (
        <div className="layout">
            <aside className="panel">
                <h1>Agentic Navigation</h1>
                <StartingPoint origin={origin} onChange={setOrigin} />
            </aside>
            <MapView origin={origin?.location ?? null} />
        </div>
    );
}
