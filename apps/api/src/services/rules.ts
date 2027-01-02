
/** A stored rule reduced to the fields the engine reads (decimals as numbers). */
export interface EvalRule {
  id: string;
  position: number;
  action: 'quarantine' | 'exempt';
  conditionType: 'flake_rate' | 'consecutive' | null;
  selectorBranch: string | null;
  selectorFile: string | null;
  selectorTag: string | null;
  flakeThreshold: number | null;
  minRuns: number | null;
  windowDays: number | null;
  consecutiveFailures: number | null;
  ttlDays: number | null;
}

/** One test result in a test's evaluation window (already fetched, decimals resolved). */
export interface TestSliceResult {
  status: string;            // passed | failed | flaky | skipped
  branch: string;            // from test_runs
  testFile: string | null;
  tags: string[];            // test_results.tags ?? []
  createdAt: Date;
}

export type RuleDecision =
  | { kind: 'quarantine'; ruleId: string; conditionType: EvalRule['conditionType']; ttlDays: number | null }
  | { kind: 'exempt'; ruleId: string }
  | { kind: 'leave'; ruleId: string }   // a quarantine rule owns it but its condition did not fire
  | { kind: 'no-match' };

const DAY = 86_400_000;

/**
 * Match `text` as a whole against a glob: `*` within a path segment, `**` across
 * segments, `?` one character except `/`, every other character itself.
 *
 * Follows every position of the glob the text read so far can lead to, so the
 * time is at most glob length x text length. A regular expression with several
 * `**` tries every way to split the text instead, which takes seconds.
 */
export function matchesGlob(glob: string, text: string): boolean {
  type Token = { kind: 'any' | 'segment' | 'one' } | { kind: 'char'; char: string };
  const tokens: Token[] = [];
  for (let i = 0; i < glob.length; i++) {
    if (glob[i] === '*' && glob[i + 1] === '*') {
      tokens.push({ kind: 'any' });
      i++;
    } else if (glob[i] === '*') tokens.push({ kind: 'segment' });
    else if (glob[i] === '?') tokens.push({ kind: 'one' });
    else tokens.push({ kind: 'char', char: glob[i] });
  }

  // `reached[i]`: the text so far matches the first `i` tokens.
  const none = [false, ...tokens.map(() => false)];
  let reached = none.with(0, true);
  const skipStars = (state: boolean[]) => {
    tokens.forEach(({ kind }, i) => {
      if (state[i] && (kind === 'any' || kind === 'segment')) state[i + 1] = true;
    });
  };
  skipStars(reached);
  for (const char of text.split('')) {
    const next = [...none];
    tokens.forEach((token, i) => {
      if (!reached[i]) return;
      if (token.kind === 'any' || (token.kind === 'segment' && char !== '/')) next[i] = true;
      else if ((token.kind === 'one' && char !== '/') || (token.kind === 'char' && token.char === char)) next[i + 1] = true;
    });
    skipStars(next);
    reached = next;
  }
  return reached[tokens.length];
}

/** Does one result fall inside a rule's selector slice? */
function resultMatchesSelectors(rule: EvalRule, res: TestSliceResult): boolean {
  if (rule.selectorBranch !== null && !matchesGlob(rule.selectorBranch, res.branch)) return false;
  if (rule.selectorFile !== null && !matchesGlob(rule.selectorFile, res.testFile ?? '')) return false;
  if (rule.selectorTag !== null && !res.tags.includes(rule.selectorTag)) return false;
  return true;
}

function flakeRateFires(rule: EvalRule, slice: TestSliceResult[]): boolean {
  // A skipped test did not run, so it says nothing about the rate.
  const ran = slice.filter((r) => r.status !== 'skipped');
  if (ran.length < Math.max(rule.minRuns ?? 1, 1)) return false;
  const bad = ran.filter((r) => r.status === 'failed' || r.status === 'flaky').length;
  return bad / ran.length >= (rule.flakeThreshold ?? 1);
}

function consecutiveFires(rule: EvalRule, slice: TestSliceResult[]): boolean {
  const k = rule.consecutiveFailures ?? Infinity;
  // newest first; `failed` increments, `passed`/`flaky` reset, `skipped` ignored
  const ordered = [...slice].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  let streak = 0;
  for (const res of ordered) {
    if (res.status === 'skipped') continue;
    if (res.status === 'failed') { streak++; if (streak >= k) return true; }
    else break; // passed or flaky resets → streak from newest is over
  }
  return streak >= k;
}

/**
 * First-matching-rule wins. A rule matches a test when >=1 of the test's
 * results falls in the rule's selector slice AND inside the rule's own window
 * (`windowDays` back from `now`; a null `windowDays` disables the time
 * filter). Each rule's condition is measured over its OWN per-rule window, not
 * the union window the caller fetched — so two rules with different
 * `windowDays` each see only their own slice. That rule owns the decision and
 * evaluation stops. Returns `no-match` when no rule's selectors match — the
 * caller then applies the legacy project-threshold decision. Pure: `now` is a
 * parameter, never read from the clock here.
 */
export function evaluateRules(rules: EvalRule[], results: TestSliceResult[], now: Date): RuleDecision {
  for (const rule of rules) {
    const cutoff = rule.windowDays != null ? now.getTime() - rule.windowDays * DAY : -Infinity;
    const slice = results.filter((res) => resultMatchesSelectors(rule, res) && res.createdAt.getTime() >= cutoff);
    if (slice.length === 0) continue; // selectors/window don't match this test → next rule
    if (rule.action === 'exempt') return { kind: 'exempt', ruleId: rule.id };
    const fires = rule.conditionType === 'consecutive'
      ? consecutiveFires(rule, slice)
      : flakeRateFires(rule, slice);
    return fires
      ? { kind: 'quarantine', ruleId: rule.id, conditionType: rule.conditionType ?? 'flake_rate', ttlDays: rule.ttlDays }
      : { kind: 'leave', ruleId: rule.id };
  }
  return { kind: 'no-match' };
}
