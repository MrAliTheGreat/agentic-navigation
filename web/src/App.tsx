import { MapView } from "./MapView";

export function App() {
    return (
        <div className="layout">
            <aside className="panel">
                <h1>Agentic Navigation</h1>
                <p>Your location comes next.</p>
            </aside>
            <MapView />
        </div>
    );
}
