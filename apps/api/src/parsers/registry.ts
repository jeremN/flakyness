import { looksLikeCtrf, parseCtrfReport } from './ctrf';
import { parseJUnitReport } from './junit';
import { parsePlaywrightReport } from './playwright';
import type { ParsedReport } from './types';

/**
 * Replace what Postgres refuses to store with U+FFFD: U+0000 (text and jsonb)
 * and lone surrogates (jsonb), such as an emoji cut in half by a length limit.
 * One such character in a test's output would otherwise fail the whole upload.
 */
function toStorable<T>(value: T): T {
  if (typeof value === 'string') return value.toWellFormed().replaceAll('\0', '\uFFFD') as T;
  if (Array.isArray(value)) return value.map(toStorable) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toStorable(v)])) as T;
  }
  return value;
}

/**
 * A report parser recognizes one CI report format and parses it into the
 * neutral `ParsedReport` shape. Adding a framework = implement this interface
 * and append to `REPORT_PARSERS` — the ingest route never changes.
 */
export interface ReportParser {
  /** Display name; used verbatim in the "Failed to parse <name> report" 400. */
  name: string;
  /** Cheap, loose shape check on the raw request body. Must not throw. */
  detect(body: string): boolean;
  /** Strict parse; throws on malformed input of this format. */
  parse(body: string): ParsedReport;
}

// `name` carries the display casing used in the 400 message, so the malformed
// path stays byte-identical to the pre-registry route.
const junitParser: ReportParser = {
  name: 'JUnit',
  detect: (body) => body.trimStart().startsWith('<'),
  parse: (body) => parseJUnitReport(body),
};

const playwrightParser: ReportParser = {
  name: 'Playwright',
  detect: (body) => {
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return false;
    }
    return typeof json === 'object' && json !== null && 'suites' in json;
  },
  parse: (body) => parsePlaywrightReport(JSON.parse(body)),
};

const ctrfParser: ReportParser = {
  name: 'CTRF',
  detect: (body) => {
    try {
      return looksLikeCtrf(JSON.parse(body));
    } catch {
      return false;
    }
  },
  parse: (body) => parseCtrfReport(JSON.parse(body)),
};

export const REPORT_PARSERS: ReportParser[] = [junitParser, playwrightParser, ctrfParser];

export type DispatchResult =
  | { ok: true; parser: string; report: ParsedReport }
  | { ok: false; kind: 'malformed'; parser: string; message: string }
  | { ok: false; kind: 'unrecognized' };

/**
 * Find the first parser that recognizes `body` and parse it. A recognized but
 * malformed body yields `{ malformed }`; a body no parser recognizes yields
 * `{ unrecognized }`. Hono-agnostic — the route maps the result to a response.
 */
export function dispatchReport(
  body: string,
  parsers: ReportParser[] = REPORT_PARSERS
): DispatchResult {
  for (const parser of parsers) {
    if (!parser.detect(body)) continue;
    try {
      const report = parser.parse(body);
      return { ok: true, parser: parser.name, report: { ...report, results: toStorable(report.results) } };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      return { ok: false, kind: 'malformed', parser: parser.name, message };
    }
  }
  return { ok: false, kind: 'unrecognized' };
}
