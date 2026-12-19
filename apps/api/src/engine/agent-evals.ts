/**
 * Lightweight agent/patch evaluation.
 *
 * Every autonomous patch gets a score so "beast" is measured, not claimed:
 * guardrails and the test gate dominate, token spend is a smaller term.
 * Records persist to agent_evaluations (migration v5) and are summarised
 * in the daily report.
 */

export interface AgentEvalInput {
  agent: string;
  taskTitle: string;
  guardrailsOk: boolean;
  guardrailViolations?: number;
  testsPassed: boolean | null; // null = not run (e.g. rejected earlier)
  shipped: boolean;
  tokensIn?: number;
  tokensOut?: number;
}

export interface AgentEvalScore {
  agent: string;
  taskTitle: string;
  score: number; // 0..100
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  guardrailsOk: boolean;
  testsPassed: boolean | null;
  shipped: boolean;
  tokensTotal: number;
  reasons: string[];
}

export function scoreAgentEval(input: AgentEvalInput): AgentEvalScore {
  const reasons: string[] = [];
  let score = 0;
  if (input.guardrailsOk) {
    score += 40;
    reasons.push('guardrails passed (+40)');
  } else {
    reasons.push(
      `guardrails failed (${input.guardrailViolations ?? 1} violation(s), +0)`,
    );
  }
  if (input.testsPassed === true) {
    score += 40;
    reasons.push('tests passed (+40)');
  } else if (input.testsPassed === false) {
    reasons.push('tests failed (+0)');
  } else {
    reasons.push('tests not run (+0)');
  }
  if (input.shipped) {
    score += 10;
    reasons.push('shipped and verified (+10)');
  }
  const tokensTotal = (input.tokensIn ?? 0) + (input.tokensOut ?? 0);
  // Free-tier budget awareness: full marks at <=4k tokens, zero at >=16k.
  const tokenScore =
    tokensTotal === 0
      ? 5
      : Math.max(0, Math.min(10, Math.round(10 * (1 - (tokensTotal - 4000) / 12000))));
  score += tokenScore;
  reasons.push(`token efficiency ${tokensTotal} tokens (+${tokenScore})`);

  const grade =
    score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  return {
    agent: input.agent,
    taskTitle: input.taskTitle,
    score,
    grade,
    guardrailsOk: input.guardrailsOk,
    testsPassed: input.testsPassed,
    shipped: input.shipped,
    tokensTotal,
    reasons,
  };
}

export function summariseEvals(evals: AgentEvalScore[]): string {
  if (evals.length === 0) return 'No agent evaluations recorded this run.';
  const avg = Math.round(evals.reduce((a, e) => a + e.score, 0) / evals.length);
  const byAgent = new Map<string, number[]>();
  for (const e of evals) {
    byAgent.set(e.agent, [...(byAgent.get(e.agent) ?? []), e.score]);
  }
  const lines = [...byAgent.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([agent, scores]) => {
      const mean = Math.round(scores.reduce((a, s) => a + s, 0) / scores.length);
      return `- ${agent}: avg ${mean}/100 over ${scores.length} patch(es)`;
    });
  return [`Average patch score: ${avg}/100 across ${evals.length} patch(es).`, ...lines].join('\n');
}
