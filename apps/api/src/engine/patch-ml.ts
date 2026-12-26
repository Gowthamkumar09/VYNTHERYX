import fs from 'node:fs';
import path from 'node:path';

/**
 * ML patch-success predictor + Glimmer judge (2026-12-26).
 *
 * Honest phases, no fake training:
 *  1. Every daily patch attempt is logged as one labelled row
 *     (reports/ml/patch-attempts.jsonl, committed with the daily report so
 *     the dataset survives ephemeral Actions runners). Rows carry only
 *     numbers/categories — never code, prompts, or secrets.
 *  2. A dependency-free logistic-regression model trains ONLY once
 *     >=200 trainable labelled attempts exist, with a time-based split,
 *     and is used only if it beats the majority-class baseline.
 *  3. Until then ordering uses a clearly-labelled heuristic prior.
 *  The model/judge only ORDER and ADVISE; patch guardrails + the full
 *  test suite remain the real gate. Nothing ships on a score alone.
 *
 * Glimmer judge: Muse Glimmer 1.5 30B (meta-models/Muse-Glimmer-1.5-30B)
 * via HuggingFace router first, then OpenRouter (env-pinned Glimmer slug
 * if set, else the openrouter/free router, labelled non-Glimmer). Judge
 * sees task text + truncated patch contents, like other fallback
 * providers already do; opt out with VYNTHERYX_GLIMMER_JUDGE=0.
 */

export const ML_MIN_TRAIN_ROWS = 200;
export const ML_MIN_CLASS_ROWS = 20;
export const GLIMMER_HF_MODEL = 'meta-models/Muse-Glimmer-1.5-30B';

export type PatchFailureStage =
  | 'none'
  | 'empty_diff'
  | 'guardrail'
  | 'judge_reject'
  | 'verify'
  | 'provider'
  | 'no_token'
  | 'commit'
  | 'unknown';

export interface PatchAttemptRow {
  ts: string;
  dateIst: string;
  issueNumber: number | null;
  category: string;
  priority: string;
  agent: string;
  providerId: string;
  model: string;
  attempt: number;
  targetFiles: number;
  acceptanceCriteria: number;
  problemChars: number;
  filesChanged: number;
  diffLines: number;
  hasTestFile: boolean;
  testPathValid: boolean;
  touchesWorkflow: boolean;
  touchesSecretPath: boolean;
  guardrailOk: boolean | null;
  guardrailViolations: number;
  judgeScore: number | null;
  judgeVerdict: string | null;
  judgeProvider: string | null;
  judgeIsGlimmer: boolean;
  /** Score predicted before the outcome was known (model or heuristic). */
  predictedScore: number;
  predictedBy: 'model' | 'heuristic';
  testsPassed: boolean | null;
  /** 1 = verified commit on GitHub, 0 = anything else. */
  outcome: 0 | 1;
  failureStage: PatchFailureStage;
  /** Provider/no-token failures say nothing about patch quality. */
  trainable: boolean;
  durationMs: number;
}

export interface PatchTaskFeatures {
  category: string;
  priority: string;
  targetFiles: number;
  acceptanceCriteria: number;
  problemChars: number;
  hasTestTarget: boolean;
}

const TEST_PATH_RE =
  /(^|\/)apps\/api\/test\/[^/]+\.test\.ts$|(^|\/)agents\/[^/]+\/test\/[^/]+\.test\.mjs$/;
const SECRET_PATH_RE = /(^|\/)(\.env|.*secret.*|.*credential.*|.*\.key|.*\.pem)$/i;

export function isExecutedTestPath(rel: string): boolean {
  return TEST_PATH_RE.test(rel.replace(/\\/g, '/'));
}

/** Features of a generated patch; contents are measured, never stored. */
export function patchFeatures(
  files: Array<{ relativePath: string; content: string }>,
  previous: Map<string, string>,
): Pick<
  PatchAttemptRow,
  | 'filesChanged'
  | 'diffLines'
  | 'hasTestFile'
  | 'testPathValid'
  | 'touchesWorkflow'
  | 'touchesSecretPath'
> {
  let diffLines = 0;
  for (const f of files) {
    const before = new Set((previous.get(f.relativePath) ?? '').split('\n'));
    for (const line of f.content.split('\n')) {
      if (!before.has(line)) diffLines++;
    }
  }
  const paths = files.map((f) => f.relativePath.replace(/\\/g, '/'));
  const testPaths = paths.filter((p) => /\.test\.(ts|mjs|js)$/.test(p));
  return {
    filesChanged: files.length,
    diffLines,
    hasTestFile: testPaths.length > 0,
    testPathValid: testPaths.length > 0 && testPaths.every(isExecutedTestPath),
    touchesWorkflow: paths.some((p) => p.startsWith('.github/workflows/')),
    touchesSecretPath: paths.some((p) => SECRET_PATH_RE.test(p)),
  };
}

export function mlDir(reportsDir: string): string {
  return path.join(reportsDir, 'ml');
}
export function attemptsPath(reportsDir: string): string {
  return path.join(mlDir(reportsDir), 'patch-attempts.jsonl');
}
export function modelPath(reportsDir: string): string {
  return path.join(mlDir(reportsDir), 'patch-model.json');
}

export function loadAttempts(reportsDir: string): PatchAttemptRow[] {
  try {
    return fs
      .readFileSync(attemptsPath(reportsDir), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as PatchAttemptRow);
  } catch {
    return [];
  }
}

export function appendAttempt(reportsDir: string, row: PatchAttemptRow): void {
  fs.mkdirSync(mlDir(reportsDir), { recursive: true });
  fs.appendFileSync(attemptsPath(reportsDir), `${JSON.stringify(row)}\n`, 'utf8');
}

// ── Feature vector ──────────────────────────────────────────────────────────
const CATEGORIES = [
  'bug', 'enhancement', 'security', 'performance', 'documentation',
  'testing', 'feature', 'maintenance', 'agent-improvement', 'automation',
];
const PROVIDER_FAMILIES = ['groq', 'gemini', 'openrouter', 'huggingface', 'other'];

export function providerFamily(providerId: string): string {
  const id = providerId.toLowerCase();
  for (const fam of PROVIDER_FAMILIES.slice(0, 4)) {
    if (id.includes(fam)) return fam;
  }
  return 'other';
}

const priorityOrdinal = (p: string): number =>
  ({ critical: 3, high: 2, medium: 1, low: 0 })[p] ?? 1;

/** Fixed-length numeric vector; unknown patch fields use missing flags. */
export function featureVector(r: {
  category: string;
  priority: string;
  providerId?: string;
  attempt?: number;
  targetFiles: number;
  acceptanceCriteria: number;
  problemChars: number;
  filesChanged?: number;
  diffLines?: number;
  hasTestFile?: boolean;
  testPathValid?: boolean;
  touchesWorkflow?: boolean;
  touchesSecretPath?: boolean;
  guardrailViolations?: number;
  judgeScore?: number | null;
}): number[] {
  const v: number[] = [
    1, // bias
    priorityOrdinal(r.priority) / 3,
    Math.log1p(r.targetFiles) / 2,
    Math.log1p(r.acceptanceCriteria) / 2,
    Math.log1p(r.problemChars) / 8,
    (r.attempt ?? 0),
    r.filesChanged === undefined ? 0 : Math.log1p(r.filesChanged) / 2,
    r.diffLines === undefined ? 0 : Math.log1p(r.diffLines) / 7,
    r.hasTestFile ? 1 : 0,
    r.testPathValid ? 1 : 0,
    r.touchesWorkflow ? 1 : 0,
    r.touchesSecretPath ? 1 : 0,
    Math.min(r.guardrailViolations ?? 0, 5) / 5,
    r.judgeScore == null ? 0.5 : r.judgeScore / 100,
    r.judgeScore == null ? 1 : 0, // judge-missing flag
    r.filesChanged === undefined ? 1 : 0, // pre-patch flag
  ];
  for (const c of CATEGORIES) v.push(r.category === c ? 1 : 0);
  const fam = providerFamily(r.providerId ?? '');
  for (const f of PROVIDER_FAMILIES) v.push(fam === f ? 1 : 0);
  return v;
}

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

export interface PatchModel {
  kind: 'logistic-regression';
  trainedAt: string;
  rowsUsed: number;
  positives: number;
  weights: number[];
  metrics: {
    testRows: number;
    accuracy: number;
    baselineAccuracy: number;
    precision: number;
    recall: number;
    auc: number;
  };
  /** True only when it beat the majority baseline on the time split. */
  usable: boolean;
}

export function loadModel(reportsDir: string): PatchModel | null {
  try {
    const m = JSON.parse(fs.readFileSync(modelPath(reportsDir), 'utf8')) as PatchModel;
    return m.kind === 'logistic-regression' && Array.isArray(m.weights) ? m : null;
  } catch {
    return null;
  }
}

function auc(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (!pos.length || !neg.length) return 0.5;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

/**
 * Train logistic regression (full-batch GD, L2) on a time split.
 * Returns null until enough real labelled data exists — never trains
 * on synthetic rows.
 */
export function trainPatchModel(
  rows: PatchAttemptRow[],
  now = new Date(),
): PatchModel | null {
  const trainable = rows
    .filter((r) => r.trainable)
    .sort((a, b) => a.ts.localeCompare(b.ts));
  const positives = trainable.filter((r) => r.outcome === 1).length;
  const negatives = trainable.length - positives;
  if (
    trainable.length < ML_MIN_TRAIN_ROWS ||
    positives < ML_MIN_CLASS_ROWS ||
    negatives < ML_MIN_CLASS_ROWS
  ) {
    return null;
  }
  const split = Math.floor(trainable.length * 0.8);
  const train = trainable.slice(0, split);
  const test = trainable.slice(split);
  const X = train.map((r) => featureVector(r));
  const y = train.map((r) => r.outcome);
  const dim = X[0].length;
  const w = new Array<number>(dim).fill(0);
  const lr = 0.5;
  const l2 = 0.01;
  for (let epoch = 0; epoch < 300; epoch++) {
    const grad = new Array<number>(dim).fill(0);
    for (let i = 0; i < X.length; i++) {
      const p = sigmoid(X[i].reduce((s, x, j) => s + x * w[j], 0));
      for (let j = 0; j < dim; j++) grad[j] += (p - y[i]) * X[i][j];
    }
    for (let j = 0; j < dim; j++) {
      w[j] -= lr * (grad[j] / X.length + (j === 0 ? 0 : l2 * w[j]));
    }
  }
  const testScores = test.map((r) =>
    sigmoid(featureVector(r).reduce((s, x, j) => s + x * w[j], 0)),
  );
  const testLabels = test.map((r) => r.outcome);
  const pred = testScores.map((s) => (s >= 0.5 ? 1 : 0));
  const tp = pred.filter((p, i) => p === 1 && testLabels[i] === 1).length;
  const fp = pred.filter((p, i) => p === 1 && testLabels[i] === 0).length;
  const fn = pred.filter((p, i) => p === 0 && testLabels[i] === 1).length;
  const accuracy =
    pred.filter((p, i) => p === testLabels[i]).length / Math.max(1, test.length);
  const testPos = testLabels.filter((l) => l === 1).length;
  const baselineAccuracy =
    Math.max(testPos, test.length - testPos) / Math.max(1, test.length);
  const modelAuc = auc(testScores, testLabels);
  return {
    kind: 'logistic-regression',
    trainedAt: now.toISOString(),
    rowsUsed: trainable.length,
    positives,
    weights: w,
    metrics: {
      testRows: test.length,
      accuracy: Number(accuracy.toFixed(4)),
      baselineAccuracy: Number(baselineAccuracy.toFixed(4)),
      precision: tp + fp ? Number((tp / (tp + fp)).toFixed(4)) : 0,
      recall: tp + fn ? Number((tp / (tp + fn)).toFixed(4)) : 0,
      auc: Number(modelAuc.toFixed(4)),
    },
    usable: accuracy > baselineAccuracy && modelAuc > 0.55,
  };
}

export function saveModel(reportsDir: string, model: PatchModel): void {
  fs.mkdirSync(mlDir(reportsDir), { recursive: true });
  fs.writeFileSync(modelPath(reportsDir), `${JSON.stringify(model, null, 2)}\n`, 'utf8');
}

/**
 * Heuristic prior used until the model is usable. Labelled heuristic in
 * every log/report — it is NOT trained ML.
 */
export function heuristicScore(
  r: Parameters<typeof featureVector>[0],
  history: PatchAttemptRow[],
): number {
  const trainable = history.filter((h) => h.trainable);
  const base =
    (trainable.filter((h) => h.outcome === 1).length + 2) /
    (trainable.length + 10); // smoothed historical pass rate
  let s = base;
  if (r.hasTestFile && r.testPathValid) s += 0.12;
  else if (r.hasTestFile) s -= 0.15; // test where nothing runs it
  if (r.touchesWorkflow || r.touchesSecretPath) s -= 0.3;
  if ((r.filesChanged ?? 0) > 4) s -= 0.08;
  if ((r.diffLines ?? 0) > 400) s -= 0.08;
  if ((r.attempt ?? 0) > 0) s -= 0.05;
  if (r.judgeScore != null) s = s * 0.6 + (r.judgeScore / 100) * 0.4;
  return Math.min(0.95, Math.max(0.02, s));
}

export function predictScore(
  r: Parameters<typeof featureVector>[0],
  model: PatchModel | null,
  history: PatchAttemptRow[],
): { score: number; by: 'model' | 'heuristic' } {
  if (model?.usable && model.weights.length === featureVector(r).length) {
    const v = featureVector(r);
    return {
      score: sigmoid(v.reduce((s, x, j) => s + x * model.weights[j], 0)),
      by: 'model',
    };
  }
  return { score: heuristicScore(r, history), by: 'heuristic' };
}

/**
 * Order the daily queue: priority tier first (security/critical work is
 * never starved by a score), predicted success inside each tier.
 */
export function orderTasksByScore<T extends PatchTaskFeatures & { priority: string }>(
  tasks: T[],
  model: PatchModel | null,
  history: PatchAttemptRow[],
): Array<T & { mlScore: number; mlBy: 'model' | 'heuristic' }> {
  return tasks
    .map((t, i) => {
      const { score, by } = predictScore(
        {
          category: t.category,
          priority: t.priority,
          targetFiles: t.targetFiles,
          acceptanceCriteria: t.acceptanceCriteria,
          problemChars: t.problemChars,
          hasTestFile: t.hasTestTarget,
          testPathValid: t.hasTestTarget,
        },
        model,
        history,
      );
      return { ...t, mlScore: score, mlBy: by, _i: i };
    })
    .sort(
      (a, b) =>
        priorityOrdinal(b.priority) - priorityOrdinal(a.priority) ||
        b.mlScore - a.mlScore ||
        a._i - b._i,
    )
    .map(({ _i, ...rest }) => rest as T & { mlScore: number; mlBy: 'model' | 'heuristic' });
}

export function mlStatusLine(
  history: PatchAttemptRow[],
  model: PatchModel | null,
): string {
  const trainable = history.filter((h) => h.trainable);
  const pos = trainable.filter((h) => h.outcome === 1).length;
  if (model?.usable) {
    return `ML patch predictor: logistic model usable (${model.rowsUsed} rows, time-split accuracy ${model.metrics.accuracy} vs baseline ${model.metrics.baselineAccuracy}, AUC ${model.metrics.auc}); ordering by model score inside priority tiers.`;
  }
  if (model) {
    return `ML patch predictor: model trained on ${model.rowsUsed} rows but NOT usable (accuracy ${model.metrics.accuracy} vs baseline ${model.metrics.baselineAccuracy}, AUC ${model.metrics.auc}); heuristic ordering until it beats baseline.`;
  }
  return `ML patch predictor: collecting dataset (${trainable.length}/${ML_MIN_TRAIN_ROWS} trainable attempts, ${pos} verified); heuristic ordering, no model trained yet.`;
}

// ── Glimmer judge ───────────────────────────────────────────────────────────
export interface JudgeVerdict {
  score: number; // 0-100
  verdict: 'pass' | 'risky' | 'reject';
  reasons: string[];
  providerId: string;
  model: string;
  isGlimmer: boolean;
}

export interface JudgeGateway {
  generateJson<T>(options: {
    providerId?: string | null;
    model?: string | null;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    systemInstruction?: string;
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    jsonSchema: Record<string, unknown>;
  }): Promise<{ data: T; provider: { id: string } }>;
  isProviderCoolingDown?(providerId: string): boolean;
  hasEnvironmentProvider?(providerId: string): boolean;
}

export function glimmerJudgeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VYNTHERYX_GLIMMER_JUDGE !== '0' && env.VYNTRIX_GLIMMER_JUDGE !== '0';
}

/** Judge candidates in order; only providers with keys are attempted. */
export function judgeCandidates(
  env: NodeJS.ProcessEnv = process.env,
): Array<{ providerId: string; model: string; isGlimmer: boolean }> {
  const out: Array<{ providerId: string; model: string; isGlimmer: boolean }> = [];
  if (env.HUGGINGFACE_API_KEY?.trim() || env.HF_TOKEN?.trim()) {
    out.push({
      providerId: 'env_huggingface',
      model: env.HUGGINGFACE_GLIMMER_MODEL?.trim() || GLIMMER_HF_MODEL,
      isGlimmer: true,
    });
  }
  if (env.OPENROUTER_API_KEY?.trim()) {
    const slug = env.OPENROUTER_GLIMMER_MODEL?.trim();
    out.push(
      slug
        ? { providerId: 'env_openrouter', model: slug, isGlimmer: true }
        : { providerId: 'env_openrouter', model: 'openrouter/free', isGlimmer: false },
    );
  }
  return out;
}

/**
 * Advisory second opinion on a generated patch. Never throws and never
 * gates shipping by itself: guardrails + tests decide. Returns null when
 * disabled, unconfigured, or every candidate fails (logged by caller).
 */
export async function judgePatch(
  gateway: JudgeGateway,
  input: {
    title: string;
    problem: string;
    expectedBehavior: string;
    files: Array<{ relativePath: string; content: string }>;
    guardrailSummary: string;
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<JudgeVerdict | null> {
  if (!glimmerJudgeEnabled(env)) return null;
  const patchText = input.files
    .map((f) => `--- ${f.relativePath}\n${f.content.slice(0, 2500)}`)
    .join('\n')
    .slice(0, 9000);
  for (const cand of judgeCandidates(env)) {
    if (gateway.hasEnvironmentProvider && !gateway.hasEnvironmentProvider(cand.providerId)) {
      continue;
    }
    if (gateway.isProviderCoolingDown?.(cand.providerId)) continue;
    try {
      const res = await gateway.generateJson<{
        score: number;
        verdict: string;
        reasons: string[];
      }>({
        providerId: cand.providerId,
        model: cand.model,
        temperature: 0.1,
        maxTokens: 512,
        timeoutMs: 45_000,
        systemInstruction:
          'You are a strict code-review judge for an autonomous engineering system. Judge ONLY whether this patch plausibly fixes the stated problem without breaking existing behaviour, removing exports/tests, or introducing security holes. Reply with JSON only.',
        messages: [
          {
            role: 'user',
            content: [
              `Task: ${input.title}`,
              `Problem: ${input.problem.slice(0, 800)}`,
              `Expected: ${input.expectedBehavior.slice(0, 500)}`,
              `Guardrails: ${input.guardrailSummary}`,
              `Patch (truncated):\n${patchText}`,
              'Return {"score":0-100,"verdict":"pass|risky|reject","reasons":["short",...]}',
            ].join('\n'),
          },
        ],
        jsonSchema: {
          type: 'object',
          properties: {
            score: { type: 'number' },
            verdict: { type: 'string' },
            reasons: { type: 'array', items: { type: 'string' } },
          },
          required: ['score', 'verdict', 'reasons'],
        },
      });
      const score = Math.min(100, Math.max(0, Number(res.data.score) || 0));
      const verdict =
        res.data.verdict === 'pass' || res.data.verdict === 'reject'
          ? res.data.verdict
          : 'risky';
      return {
        score,
        verdict,
        reasons: (res.data.reasons ?? []).slice(0, 4).map((r) => String(r).slice(0, 160)),
        providerId: cand.providerId,
        model: cand.model,
        isGlimmer: cand.isGlimmer,
      };
    } catch {
      // Fall through to the next candidate (HF no-credit -> OpenRouter).
    }
  }
  return null;
}
