import type {
  AuditCategory,
  AuditDetail,
  AuditList,
  AuditRegression,
  AuditResult,
  AuditRun,
  AuditSeverity,
} from '../app.d';
import { formatDuration } from './format';
import type { IconName } from './icons';

/** Audits on the page, and bars in each chart. */
export const AUDITS_SHOWN = 30;

export const CATEGORIES: { value: AuditCategory; label: string }[] = [
  { value: 'a11y', label: 'Accessibility' },
  { value: 'seo', label: 'SEO' },
  { value: 'perf', label: 'Performance' },
];

const categoryLabel = (category: AuditCategory) => CATEGORIES.find(({ value }) => value === category)!.label;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The branch to show when the address names none: a score over time only means something on one branch. */
export function branchToShow({ branches, defaultBranch }: Pick<AuditList, 'branches' | 'defaultBranch'>): string | null {
  return branches.includes(defaultBranch) ? defaultBranch : (branches[0] ?? null);
}

/** A score from 0 to 1 as points out of 100. Only a perfect score gives 100. */
export function points(score: number): number {
  return score < 1 ? Math.min(99, Math.round(score * 100)) : 100;
}

interface ScoreLook {
  label: string;
  text: string;
  /** Background of a bar or a dot. */
  fill: string;
}

export const GOOD_FROM = 90;
export const POOR_BELOW = 50;

export function scoreLook(score: number | null): ScoreLook {
  if (score === null) return { label: 'Not measured', text: 'text-fg-muted', fill: 'bg-track' };
  const value = points(score);
  if (value >= GOOD_FROM) return { label: 'Good', text: 'text-success-text', fill: 'bg-success' };
  if (value >= POOR_BELOW) return { label: 'To improve', text: 'text-warning-text', fill: 'bg-warning' };
  return { label: 'Poor', text: 'text-danger-text', fill: 'bg-danger' };
}

/** "4 points lower than the previous audit". `null` when one of the two has no score. */
export function scoreChange(current: number | null, previous: number | null | undefined): string | null {
  if (current === null || previous === null || previous === undefined) return null;
  const change = points(current) - points(previous);
  if (change === 0) return 'Same as the previous audit';
  return `${plural(Math.abs(change), 'point')} ${change > 0 ? 'higher' : 'lower'} than the previous audit`;
}

/** "12 page loads, 1 failed": the same address on two devices is loaded twice. */
export function loadsLabel({ pageCount, failedPages }: Pick<AuditRun, 'pageCount' | 'failedPages'>): string {
  return plural(pageCount, 'page load') + (failedPages > 0 ? `, ${failedPages} failed` : '');
}

const pages = (places: { url: string }[]) => new Set(places.map(({ url }) => url)).size;

/** The one sentence at the top of the page of an audit. */
export function auditHeadline({ run, regressions, previousRunId }: Pick<AuditDetail, 'run' | 'regressions' | 'previousRunId'>): string {
  const failed = pages(run.pageErrors ?? []);
  const worse = pages(regressions);
  if (run.failedPages > 0 && run.failedPages === run.pageCount) return 'No page could be loaded';
  if (worse > 0) return `${plural(worse, 'page')} got worse${failed ? `, ${failed} did not load` : ''}`;
  if (failed > 0) return `${plural(failed, 'page')} did not load`;
  return previousRunId ? 'Nothing got worse' : `First audit on ${run.branch}`;
}

/** What the audit is compared with, under the headline. */
export function comparedWith({ run, previousRunId }: Pick<AuditDetail, 'run' | 'previousRunId'>): string {
  return previousRunId
    ? `Compared with the previous audit on ${run.branch}`
    : `There is no earlier audit on ${run.branch} to compare with`;
}

/** The address of the site when every page is on the same one. */
export function commonOrigin(urls: string[]): string | null {
  const origins = new Set(urls.map((url) => new URL(url).origin));
  const [origin] = origins;
  // An address that is not http has the origin "null".
  return origins.size === 1 && origin !== 'null' ? origin : null;
}

/** "/about?lang=fr" on a common site, the whole address otherwise. */
export function pageLabel(url: string, origin: string | null): string {
  return origin && url.startsWith(`${origin}/`) ? url.slice(origin.length) : url;
}

interface Look {
  label: string;
  icon: IconName;
  text: string;
  tile: string;
}

const danger = { text: 'text-danger-text', tile: 'bg-danger-soft text-danger-text' };
const warning = { text: 'text-warning-text', tile: 'bg-warning-soft text-warning-text' };
const neutral = { text: 'text-fg', tile: 'bg-subtle text-fg-muted' };

const SEVERITIES: Record<AuditSeverity, Look> = {
  critical: { label: 'Critical', icon: 'circle-x', ...danger },
  serious: { label: 'Serious', icon: 'circle-alert', ...danger },
  moderate: { label: 'Moderate', icon: 'circle-alert', ...warning },
  minor: { label: 'Minor', icon: 'circle-alert', ...neutral },
  info: { label: 'Info', icon: 'minus', ...neutral },
};
const SEVERITY_ORDER = Object.keys(SEVERITIES) as AuditSeverity[];

/** One problem, with every page that has it. */
export interface Finding {
  key: string;
  category: AuditCategory;
  title: string;
  look: Look;
  /** "Accessibility, on 3 pages" */
  summary: string;
  places: { url: string; devices: string[]; detail: string }[];
}

interface Occurrence {
  url: string;
  device: string;
  category: AuditCategory;
  key: string;
  look: Look;
  /** The wording of this page; the same problem can be worded with its own numbers on each. */
  message: string;
  /** Title when the pages do not share one message. */
  fallback: string;
  detail: string;
}

const METRICS: Record<string, { label: string; short: string }> = {
  lcp: { label: 'Largest Contentful Paint', short: 'LCP' },
  fcp: { label: 'First Contentful Paint', short: 'FCP' },
  tbt: { label: 'Total Blocking Time', short: 'TBT' },
  cls: { label: 'Cumulative Layout Shift', short: 'CLS' },
  ttfb: { label: 'Time to First Byte', short: 'TTFB' },
};

/** "meta-description-missing" gives "Meta description missing", "lcp-poor" gives "Largest Contentful Paint: poor" */
function readableId(id: string): string {
  const [first, ...rest] = id.split('-');
  if (METRICS[first] && rest.length > 0) return `${METRICS[first].label}: ${rest.join(' ')}`;
  const words = id.replace(/[-_]+/g, ' ').trim() || id;
  return words[0].toUpperCase() + words.slice(1);
}

function group(occurrences: Occurrence[]): Finding[] {
  const groups = new Map<string, Occurrence[]>();
  for (const item of occurrences) {
    const key = `${item.category} ${item.key}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups].map(([key, items]) => {
    const { category, message, fallback } = items[0];
    const sameMessage = items.every((item) => item.message === message);
    const places = new Map<string, Finding['places'][number]>();
    for (const item of items) {
      const detail = [sameMessage ? '' : item.message, item.detail].filter(Boolean).join(', ');
      const place = places.get(`${item.url} ${detail}`);
      if (place) place.devices.push(item.device);
      else places.set(`${item.url} ${detail}`, { url: item.url, devices: [item.device], detail });
    }
    return {
      key,
      category,
      title: sameMessage ? message : fallback,
      look: items[0].look,
      summary: `${categoryLabel(category)}, on ${plural(pages(items), 'page')}`,
      places: [...places.values()],
    };
  });
}

const metricValue = (metric: string, value: number) =>
  metric === 'cls' ? String(Number(value.toFixed(3))) : formatDuration(Math.round(value));

/** What got worse since the previous audit, in the order of the API: new problems first. */
export function regressionFindings(regressions: AuditRegression[]): Finding[] {
  return group(
    regressions.map((item) => {
      const { url, device, category } = item;
      if (item.kind === 'new_issue') {
        const look = SEVERITIES[item.severity];
        return {
          url, device, category, key: `issue ${item.issueId}`, message: item.message, fallback: readableId(item.issueId), detail: '',
          look: { ...look, label: `New, ${look.label.toLowerCase()}` },
        };
      }
      const isScore = item.kind === 'score';
      const message = isScore ? `${categoryLabel(category)} score dropped` : `${METRICS[item.metric]?.label ?? item.metric} got worse`;
      const show = (value: number) => (isScore ? String(points(value)) : metricValue(item.metric, value));
      return {
        url, device, category, key: isScore ? 'score' : `metric ${item.metric}`, message, fallback: message,
        detail: `from ${show(item.previous)} to ${show(item.current)}`,
        look: { label: isScore ? 'Lower score' : item.metric === 'cls' ? 'Less stable' : 'Slower', icon: isScore ? 'arrow-down' : 'timer', ...warning },
      };
    })
  );
}

/** Every problem of the audit, the most severe first, then the most widespread. */
export function issueFindings(results: Pick<AuditResult, 'url' | 'device' | 'category' | 'issues'>[]): Finding[] {
  // Most severe first: a group takes the look of its first page.
  const all = results
    .flatMap(({ url, device, category, issues }) => issues.map((issue) => ({ url, device, category, ...issue })))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const rank = (finding: Finding) => SEVERITY_ORDER.findIndex((severity) => SEVERITIES[severity] === finding.look);
  return group(
    all.map(({ url, device, category, id, severity, message, count }) => ({
      url, device, category, key: id, message, fallback: readableId(id), look: SEVERITIES[severity],
      detail: count ? plural(count, 'element') : '',
    }))
  ).sort((a, b) => rank(a) - rank(b) || b.places.length - a.places.length);
}

export interface PageScores {
  url: string;
  device: string;
  /** Why the page did not load. */
  error: string | null;
  scores: Record<AuditCategory, number | null>;
  /** "LCP 2.9s, CLS 0.02" */
  metrics: string;
}

/** One line per page and device: those that did not load, then the worst score first. */
export function pageScores({ run, results }: Pick<AuditDetail, 'run' | 'results'>): PageScores[] {
  const empty = () => ({ a11y: null, seo: null, perf: null });
  const loaded = new Map<string, PageScores>();
  for (const { url, device, category, score, metrics } of results) {
    const key = `${url} ${device}`;
    const line = loaded.get(key) ?? { url, device, error: null, scores: empty(), metrics: '' };
    loaded.set(key, line);
    line.scores[category] = score === null ? null : Number(score);
    if (metrics) {
      line.metrics = Object.keys(METRICS)
        .filter((metric) => typeof metrics[metric] === 'number')
        .map((metric) => `${METRICS[metric].short} ${metricValue(metric, metrics[metric])}`)
        .join(', ');
    }
  }
  const worst = ({ scores }: PageScores) => Math.min(...Object.values(scores).map((score) => score ?? 1));
  return [
    ...(run.pageErrors ?? []).map(({ url, device, error }) => ({ url, device, error, scores: empty(), metrics: '' })),
    ...[...loaded.values()].sort((a, b) => worst(a) - worst(b)),
  ];
}
