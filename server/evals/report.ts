import { PROMPT_VERSION } from "../src/ai/prompt";
import type { CaseResult } from "./runner";

function percentile(values: number[], share: number) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(share * sorted.length) - 1] ?? 0;
}

export function measure(results: CaseResult[]) {
    const requests = results.flatMap((result) => result.traces);
    const toolCalls = requests.flatMap((request) => request.toolCalls);
    const latencies = requests.map((request) => request.latencyMs);
    return {
        cases: results.length,
        passed: results.filter((result) => result.passed).length,
        askedRight: results.filter((result) => result.askedRight).length,
        requests: requests.length,
        fellBack: requests.filter((request) => request.outcome === "fallback").length,
        toolCalls: toolCalls.length,
        validToolCalls: toolCalls.filter((call) => call.outcome !== "invalid").length,
        p50Ms: percentile(latencies, 0.5),
        p95Ms: percentile(latencies, 0.95),
        costUsd: requests.reduce((total, request) => total + request.costUsd, 0),
    };
}

function share(count: number, of: number) {
    const percent = of === 0 ? 0 : Math.round((100 * count) / of);
    return `${count} of ${of} (${percent}%)`;
}

function cell(text: string) {
    return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function caseRow({ name, adversarial, expected, actual, passed }: CaseResult) {
    const label = adversarial ? `${name} (adversarial)` : name;
    return `| ${label} | ${cell(expected)} | ${cell(actual)} | ${passed ? "Pass" : "**Fail**"} |`;
}

export function reportMarkdown(results: CaseResult[], model: string, date: Date) {
    const m = measure(results);
    const costPerRequest = m.requests === 0 ? 0 : m.costUsd / m.requests;
    return `# Eval report

${date.toISOString().slice(0, 10)}, model \`${model}\`, prompt \`${PROMPT_VERSION}\`. All cases use the simulated places and routes.

| Metric | Result | Counted as |
|---|---|---|
| Task success | ${share(m.passed, m.cases)} | Cases whose expectation held |
| Tool-call correctness | ${share(m.validToolCalls, m.toolCalls)} | Tool calls that were allowed, had valid arguments and used real refs |
| Clarification quality | ${share(m.askedRight, m.cases)} | Cases where the AI asked a question exactly when it should have |
| Latency | p50 ${m.p50Ms} ms, p95 ${m.p95Ms} ms | Per request, ${m.requests} requests |
| Cost | $${m.costUsd.toFixed(4)} in all, $${costPerRequest.toFixed(5)} per request | Tokens times Google's price |
| Failure rate | ${share(m.fellBack, m.requests)} | Requests that ended in the manual form. Outage cases expect this. |

| Case | Expected | Actual | Result |
|---|---|---|---|
${results.map(caseRow).join("\n")}
`;
}
