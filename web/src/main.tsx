import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startSession } from "./api";
import { App } from "./App";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
root.render(<p className="page">Loading…</p>);

try {
    await startSession();
    root.render(
        <StrictMode>
            <App />
        </StrictMode>,
    );
} catch (err) {
    root.render(
        <div className="page">
            <p className="error">{(err as Error).message}</p>
            <button onClick={() => location.reload()}>Try again</button>
        </div>,
    );
}
