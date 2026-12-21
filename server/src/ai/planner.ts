import { readFileSync } from "node:fs";
import path from "node:path";

// Any change to the prompt gets a new file and a new version, so every trace and eval result says which prompt made it.
export const PROMPT_VERSION = "planner.v1";

const PROMPT = readFileSync(path.join(import.meta.dirname, "prompts", `${PROMPT_VERSION}.md`), "utf8");

export function systemPrompt({ hasOrigin }: { hasOrigin: boolean }) {
    const start = hasOrigin
        ? "The user's starting point is known. The tools use it automatically."
        : "The user's starting point is unknown. Before planning a route, use `ask_user` to ask where they are starting from.";
    return `${PROMPT}\n# This request\n\n${start}\n`;
}
