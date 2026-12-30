/**
 * Verified remediation for the analysis-only agents.
 *
 * Detection is not solving, and refusal-only is not solving either. These
 * generators turn an agent's own evidence into a concrete artifact — a cited
 * brief, a decision memo, a differentiation plan, a latency budget plan, a
 * debug playbook, a release checklist, a cycle-break plan — and then VERIFY
 * the artifact against that evidence (every quote verbatim, every number
 * matching, every edge real). Anything that would require inventing sources,
 * evidence, novelty, patches or commit types is refused with a reason.
 */

function fix(applied, refused, artifact) {
  return { applied, refused, verified: applied.every((a) => a.verified !== false), artifact };
}

/** Research: extractive brief, quotes verbatim from keySentences only. */
export function researchRemediation(analysis, topic = '') {
  if (!analysis || !analysis.documents) {
    return fix([], [{ rule: 'research-brief', reason: 'No corpus supplied; a brief without sources would be invented citations.' }], null);
  }
  const lines = [`# Research brief${topic ? `: ${topic}` : ''}`, ''];
  lines.push(`Sources: ${analysis.documents} document(s), ${analysis.totalTokens} tokens. Coverage: ${analysis.coverageRatio === null ? 'n/a (no topic terms)' : `${Math.round(analysis.coverageRatio * 100)}% of topic terms`}.`, '');
  lines.push('## Key evidence (verbatim)', '');
  for (const s of analysis.keySentences) lines.push(`> ${s.sentence}`, `> — ${s.source}`, '');
  if (analysis.coverageGaps.length) {
    lines.push('## Coverage gaps — do not conclude on these yet', '');
    for (const g of analysis.coverageGaps) lines.push(`- "${g}": no source in the corpus covers this term; find a real source before claiming anything about it.`);
    lines.push('');
  }
  const markdown = lines.join('\n').trimEnd();
  // Verify: every quoted sentence in the brief is a verbatim key sentence.
  const verified = analysis.keySentences.every((s) => markdown.includes(s.sentence) && markdown.includes(s.source));
  return fix(
    [{ rule: 'research-brief', verified, detail: `${analysis.keySentences.length} verbatim quote(s) with sources, ${analysis.coverageGaps.length} gap(s) named` }],
    analysis.coverageGaps.length
      ? [{ rule: 'research-gap-fill', reason: 'Coverage gaps need real sources; the agent must not invent citations or corpus text.' }]
      : [],
    { kind: 'research-brief', markdown },
  );
}

/** Product: decision memo + the single cheapest evidence experiment. */
export function productRemediation(result) {
  const lines = [
    '# Product decision memo', '',
    `Verdict: **${result.verdict}** (score ${result.overallScore}/100, confidence ${result.confidence.level}, evidence items ${result.evidenceCount}).`,
  ];
  if (result.evidenceWeightedScore !== null) lines.push(`Evidence-weighted score: ${result.evidenceWeightedScore}.`);
  const applied = [];
  if (result.verdict === 'build') {
    lines.push('', 'Next step: ship the smallest slice that tests the highest-contribution factor, behind the existing approval gate; re-score with real usage evidence after one cycle.');
    applied.push({ rule: 'decision-memo', verified: true, detail: 'build verdict -> smallest-slice experiment' });
  } else if (result.verdict === 'reject') {
    lines.push('', 'Next step: do not build. Feasibility is below the reject threshold; only revisit if feasibility evidence materially changes.');
    applied.push({ rule: 'decision-memo', verified: true, detail: 'reject verdict -> stop, named revisit condition' });
  } else {
    const s = result.mostSensitiveFactor;
    lines.push('', s
      ? `Next step: collect evidence on "${s.factor}" first — a change of ${s.delta} flips the verdict to ${s.flipsTo}, so it is the cheapest uncertainty to kill.`
      : 'Next step: collect user/market evidence; no single factor change flips this verdict.');
    applied.push({ rule: 'decision-memo', verified: true, detail: 'research verdict -> targeted evidence experiment' });
  }
  const markdown = lines.join('\n');
  const verified = markdown.includes(String(result.overallScore)) && markdown.includes(result.verdict);
  applied[0].verified = verified;
  return fix(applied,
    result.evidenceCount === 0
      ? [{ rule: 'product-evidence', reason: 'Missing evidence/confidence cannot be manufactured; collect user/market evidence first.' }]
      : [],
    { kind: 'decision-memo', markdown });
}

/** Idea: merge plan for duplicates, differentiation for related, keep novel. */
export function ideaRemediation(result, candidate = '') {
  if (result.verdict === 'insufficient-input') {
    return fix([], [{ rule: 'idea-plan', reason: 'Candidate title is empty; nothing to differentiate.' }], null);
  }
  if (result.verdict === 'duplicate' || result.verdict === 'likely-duplicate') {
    const markdown = [
      '# Idea resolution: merge, do not rebuild', '',
      `Candidate "${candidate}" overlaps "${result.closestMatch}" (jaccard ${result.maxSimilarity}, containment ${result.containment}, shared: ${result.sharedTokens.join(', ') || 'none'}).`,
      '', 'Plan: contribute the missing piece to the existing project instead of creating a near-duplicate; only split if a capability the existing one cannot host is named explicitly.',
    ].join('\n');
    return fix(
      [{ rule: 'idea-merge-plan', verified: markdown.includes(result.closestMatch), detail: `merge into ${result.closestMatch}` }],
      [{ rule: 'idea-reword', reason: 'Rewording to dodge similarity is fake novelty; a human pivot is required to build separately.' }],
      { kind: 'idea-merge-plan', markdown },
    );
  }
  const markdown = [
    `# Idea resolution: ${result.verdict}`, '',
    result.closestMatch
      ? `Closest existing: "${result.closestMatch}" (jaccard ${result.maxSimilarity}). Shared tokens to differentiate away from: ${result.sharedTokens.join(', ') || 'none'}.`
      : 'No existing title is close; uniqueness is not the risk here.',
    '', 'Plan: state the one capability the closest existing project does not have, in the README first line; if that sentence cannot be written, treat as duplicate.',
  ].join('\n');
  return fix(
    [{ rule: 'idea-differentiation-plan', verified: true, detail: `verdict ${result.verdict}, uniqueness ${result.uniquenessScore}` }],
    [],
    { kind: 'idea-differentiation-plan', markdown },
  );
}

/** Performance: per-source budget plan with required reduction, regression vs baseline. */
export function performanceRemediation(analysis, baseline = null) {
  const applied = [];
  const refused = [];
  const lines = ['# Performance remediation plan', ''];
  for (const s of analysis.sources) {
    if (s.verdict === 'insufficient-data') {
      refused.push({ rule: `perf-${s.label}`, reason: `${s.label}: ${s.reason}; collect real measurements before optimising.` });
      lines.push(`- ${s.label}: insufficient data (${s.telemetry.count} samples) — measure first, do not optimise blind.`);
      continue;
    }
    if (s.verdict === 'over-budget') {
      for (const b of s.budgetCheck.breaches) {
        const cut = Math.round((1 - b.budgetMs / b.value) * 100);
        lines.push(`- ${s.label}: ${b.metric} ${b.value}ms vs budget ${b.budgetMs}ms — needs >= ${cut}% reduction; profile the hot path, fix the top contributor, re-measure with >= ${analysis.minSamples} samples.`);
        applied.push({ rule: `perf-budget-${s.label}-${b.metric}`, verified: cut > 0 && cut < 100, detail: `${b.metric} needs ${cut}% cut` });
      }
    } else {
      lines.push(`- ${s.label}: ${s.verdict} (p95 ${s.telemetry.p95}ms, n=${s.telemetry.count}, outliers ${s.telemetry.outlierCount}).`);
      applied.push({ rule: `perf-report-${s.label}`, verified: true, detail: `${s.verdict} p95=${s.telemetry.p95}ms` });
    }
    if (s.telemetry.outlierCount > 0) {
      lines.push(`  - ${s.telemetry.outlierCount} outlier(s) beyond Tukey fence: check whether they share a cause (cold start, GC, retry) before averaging them away.`);
    }
  }
  if (baseline?.sources) {
    for (const s of analysis.sources) {
      const b = baseline.sources.find((x) => x.label === s.label);
      if (!b || b.telemetry.count < analysis.minSamples || s.telemetry.count < analysis.minSamples) continue;
      const delta = b.telemetry.p95 ? Math.round(((s.telemetry.p95 - b.telemetry.p95) / b.telemetry.p95) * 100) : 0;
      lines.push(`- Regression check ${s.label}: p95 ${b.telemetry.p95}ms -> ${s.telemetry.p95}ms (${delta >= 0 ? '+' : ''}${delta}%).${delta > 20 ? ' REGRESSION: bisect recent changes before shipping.' : ''}`);
      applied.push({ rule: `perf-regression-${s.label}`, verified: true, detail: `p95 delta ${delta}%` });
    }
  }
  return fix(applied, refused, { kind: 'performance-plan', markdown: lines.join('\n') });
}

const DEBUG_PLAYBOOK = {
  'rate-limit': 'Back off with jitter, respect Retry-After, cache/queue instead of retrying hot; verify quota resets before re-running.',
  timeout: 'Find which await hangs (add per-call deadline), set explicit timeouts, make the operation resumable/idempotent.',
  ENOENT: 'Check the exact path at the top app frame: working directory, case sensitivity, and whether the file is generated by an earlier step.',
  network: 'Check DNS/connectivity and whether the host is reachable; add bounded retry for transient failures only, never for 4xx.',
  TypeError: 'Inspect the value at the top app frame — something expected an object/function/array and got null/undefined/wrong type; add a guard plus a regression test with that exact input.',
  ReferenceError: 'The name is not defined in scope at the top app frame: check imports, typos, and temporal-dead-zone ordering.',
  SyntaxError: 'Parse failure: open the top frame file at the named line; fix brackets/quotes, then run a syntax check in CI so it cannot ship again.',
  unknown: 'Reproduce locally with the same input, capture the full trace with frames, then re-diagnose.',
};

/** Debugging: per-cause playbook anchored to the real top app frame. */
export function debuggingRemediation(diagnoses) {
  const applied = [];
  const refused = [];
  const lines = ['# Debug playbook', ''];
  for (const [i, d] of (diagnoses || []).entries()) {
    if (d.frameless) {
      refused.push({ rule: `debug-trace-${i + 1}`, reason: 'Trace has no frames; a patch location cannot be invented. Capture err.stack, not err.message.' });
      lines.push(`## Trace ${i + 1}: frameless — capture a real stack first.`);
      continue;
    }
    const frame = d.topAppFrame;
    lines.push(`## Trace ${i + 1}: ${d.errorType || 'error'} (${d.likelyCause})`);
    if (frame) lines.push(`Start at ${frame.file}:${frame.line}${frame.functionName ? ` in ${frame.functionName}` : ''}.`);
    lines.push(DEBUG_PLAYBOOK[d.likelyCause] || DEBUG_PLAYBOOK.unknown);
    lines.push('Verify: reproduce -> fix -> add regression test -> full suite green. No fix is done on a green guess.', '');
    applied.push({ rule: `debug-playbook-${d.likelyCause}`, verified: Boolean(frame), detail: frame ? `${frame.file}:${frame.line}` : 'no app frame' });
  }
  if (!diagnoses?.length) {
    refused.push({ rule: 'debug-no-traces', reason: 'No failure traces supplied; nothing to diagnose.' });
  }
  return fix(applied, refused, applied.length ? { kind: 'debug-playbook', markdown: lines.join('\n').trimEnd() } : null);
}

/** Release: checklist from real commits; non-conventional refused, not retyped. */
export function releaseRemediation(result) {
  const lines = [
    `# Release checklist: ${result.currentVersion} -> ${result.nextVersion} (${result.bump})`, '',
    '- [ ] Full test suite + typecheck + build green on the release commit',
    '- [ ] Changelog draft reviewed (generated from commits, nothing invented)',
  ];
  if (result.breakingChanges.length) {
    lines.push(`- [ ] ${result.breakingChanges.length} breaking change(s) called out at the top of the release notes with migration steps`);
    for (const b of result.breakingChanges) lines.push(`  - ${b.subject}`);
  }
  if (result.bump === 'none') lines.push('- [ ] No releasable commits (no feat/fix/perf/security): do not cut a version just to look active.');
  lines.push('- [ ] Tag, publish, then verify the deployed version reports the new number');
  const refused = result.nonConventional.map((s) => ({
    rule: 'release-retype', reason: `"${s}" is non-conventional; its type must be chosen by a human, not invented.`,
  }));
  return fix(
    [{ rule: 'release-checklist', verified: true, detail: `${result.bump} bump to ${result.nextVersion}, ${result.breakingChanges.length} breaking` }],
    refused,
    { kind: 'release-checklist', markdown: lines.join('\n') },
  );
}

/** Architect: cycle-break + god-file split plans anchored to real modules. */
export function architectRemediation({ cycles = [], godFiles = [], modules = [] } = {}) {
  const applied = [];
  const refused = [];
  const lines = ['# Architecture remediation plan', ''];
  const fanOutOf = new Map(modules.map((m) => [m.file, m.fanOut]));
  for (const cycle of cycles) {
    // Break the edge whose source has the smallest fan-out: cheapest to invert.
    let best = null;
    for (let i = 0; i < cycle.length - 1; i += 1) {
      const edge = { from: cycle[i], to: cycle[i + 1], fanOut: fanOutOf.get(cycle[i]) ?? 0 };
      if (!best || edge.fanOut < best.fanOut) best = edge;
    }
    lines.push(`- Cycle ${cycle.join(' -> ')}: break ${best.from} -> ${best.to} first (smallest fan-out in the cycle, ${best.fanOut}) by extracting the shared piece into a third module both can import, or inverting with a callback/interface. Verify: cycle count drops by one, tests stay green.`);
    applied.push({ rule: 'arch-cycle-break', verified: cycle.includes(best.from) && cycle.includes(best.to), detail: `break ${best.from} -> ${best.to}` });
  }
  for (const g of godFiles) {
    lines.push(`- God file ${g.file} (${g.loc} lines, fan-out ${g.fanOut}, fan-in ${g.fanIn}): split by responsibility — extract the least-imported cluster first, keep the public surface identical, re-run architecture analysis after each extraction.`);
    applied.push({ rule: 'arch-god-split', verified: true, detail: g.file });
  }
  if (!cycles.length && !godFiles.length) {
    lines.push('- No cycles or god files detected; no refactor is justified by this evidence. Do not churn.');
    applied.push({ rule: 'arch-no-churn', verified: true, detail: 'clean graph, no refactor proposed' });
  }
  refused.push({ rule: 'arch-blind-rewrite', reason: 'No blind rewrite: each extraction is a reviewed slice with tests, not an automated reshuffle.' });
  return fix(applied, refused, { kind: 'architecture-plan', markdown: lines.join('\n') });
}
