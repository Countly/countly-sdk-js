// @vitest-environment node
import { afterEach, describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { compare, decodeEntities, formatSummary, parseJunit, readResults, run, toList, validateList, TO_ANALYZE } from '../../../.github/scripts/known-failures.mjs';

const SPEC_A = 'tests/cypress/e2e/a.cy.js';
const SPEC_B = 'tests/cypress/e2e/b.cy.js';
const folders = [];

/**
 * Escapes text for an XML attribute.
 * @param {string} text - the text
 * @returns {string} the escaped text
 */
function xmlAttribute(text) {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Builds a junit file the way the Cypress junit reporter writes one spec file.
 * @param {string} spec - the spec file of the root suite
 * @param {{ name: string, status?: string, message?: string }[]} cases - the test cases
 * @returns {string} the XML
 */
function junit(spec, cases) {
  const testcases = cases.map(({ name, status = 'passed', message = '' }) => {
    const open = `    <testcase name="${xmlAttribute(name)}" time="0.100" classname="${xmlAttribute(name)}">`;
    if (status === 'failed') {
      return `${open}\n      <failure message="${xmlAttribute(message)}" type="AssertionError"><![CDATA[${message}\n    at </testcase><testcase name="inside a stack"><failure message="not a test">]]></failure>\n    </testcase>`;
    }
    if (status === 'skipped') {
      return `${open}\n      <skipped/>\n    </testcase>`;
    }
    return `${open}\n    </testcase>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="Mocha Tests" time="1.000" tests="${cases.length}" failures="0">`,
    `  <testsuite name="Root Suite" timestamp="2026-12-05T00:00:00" tests="0" file="${spec}" time="0.000" failures="0">`,
    '  </testsuite>',
    `  <testsuite name="Suite" timestamp="2026-12-05T00:00:00" tests="${cases.length}" time="1.000" failures="0">`,
    ...testcases,
    '  </testsuite>',
    '</testsuites>',
  ].join('\n');
}

/**
 * Creates a working folder with spec files, junit results and, when given, a list of known failures.
 * @param {{ specs: string[], results: Record<string, string>, list?: object }} setup - the content
 * @returns {string} the folder
 */
function workspace({ specs, results, list }) {
  const folder = mkdtempSync(join(tmpdir(), 'known-failures-'));
  folders.push(folder);
  for (const spec of specs) {
    mkdirSync(dirname(join(folder, spec)), { recursive: true });
    writeFileSync(join(folder, spec), '');
  }
  mkdirSync(join(folder, 'results'));
  for (const [name, xml] of Object.entries(results)) {
    writeFileSync(join(folder, 'results', name), xml);
  }
  if (list) {
    writeFileSync(join(folder, 'list.json'), JSON.stringify(list));
  }
  return folder;
}

/**
 * Runs the script in a working folder and collects what it prints and the job summary it writes.
 * @param {string} folder - the working folder
 * @param {string[]} args - the arguments
 * @returns {{ code: number, lines: string[], summary: string }} the exit code, the printed lines and the summary
 */
function runIn(folder, args) {
  const lines = [];
  const summaryFile = join(folder, 'summary.md');
  writeFileSync(summaryFile, '');
  const code = run(args, { cwd: folder, env: { GITHUB_STEP_SUMMARY: summaryFile }, log: (line) => lines.push(line) });
  return { code, lines, summary: readFileSync(summaryFile, 'utf8') };
}

const CHECK = ['--list', 'list.json', '--specs', 'tests/cypress/e2e', '--results', 'results', '--label', 'legacy (chrome)'];
const LIST = {
  causes: { decided: 'The guide decides otherwise.', [TO_ANALYZE]: 'Not analyzed yet.' },
  tests: [{ spec: SPEC_A, test: 'Suite known', cause: 'decided' }],
};

afterEach(() => {
  folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true }));
});

describe('parseJunit', () => {
  it('reads the spec file of the root suite and the status and message of each test', () => {
    const result = parseJunit(junit(SPEC_A, [
      { name: 'Suite passes' },
      { name: 'Suite fails', status: 'failed', message: 'expected 10 to equal 7' },
      { name: 'Suite is skipped', status: 'skipped' },
    ]));
    expect(result.spec).toBe(SPEC_A);
    expect(result.tests).toEqual([
      { name: 'Suite passes', status: 'passed', message: '' },
      { name: 'Suite fails', status: 'failed', message: 'expected 10 to equal 7' },
      { name: 'Suite is skipped', status: 'skipped', message: '' },
    ]);
  });

  it('decodes the entities of a title and ignores the tags inside a failure text', () => {
    const result = parseJunit(junit(SPEC_A, [{ name: 'Suite reads "a" & <b>', status: 'failed', message: "expected null to equal ''" }]));
    expect(result.tests).toEqual([{ name: 'Suite reads "a" & <b>', status: 'failed', message: "expected null to equal ''" }]);
    expect(decodeEntities('&#x41;&#66;&apos;&amp;lt;')).toBe("AB'&lt;");
  });
});

describe('readResults', () => {
  it('counts a title that occurs twice in a spec file as failed when one of them fails', () => {
    const folder = workspace({
      specs: [],
      results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite twice' }, { name: 'Suite twice', status: 'failed', message: 'boom' }]) },
    });
    const results = readResults(join(folder, 'results'));
    expect([...results.specs]).toEqual([SPEC_A]);
    expect([...results.tests.values()]).toEqual([{ spec: SPEC_A, name: 'Suite twice', status: 'failed', message: 'boom' }]);
  });
});

describe('compare', () => {
  it('separates known and new failures and finds listed tests that passed or did not run and spec files without results', () => {
    const folder = workspace({
      specs: [],
      results: {
        'a.xml': junit(SPEC_A, [
          { name: 'Suite known', status: 'failed', message: 'expected 1 to equal 2' },
          { name: 'Suite new', status: 'failed', message: 'expected 3 to equal 4' },
          { name: 'Suite fixed' },
        ]),
      },
    });
    const list = {
      causes: LIST.causes,
      tests: [
        { spec: SPEC_A, test: 'Suite known', cause: 'decided' },
        { spec: SPEC_A, test: 'Suite fixed', cause: 'decided' },
        { spec: SPEC_A, test: 'Suite renamed', cause: TO_ANALYZE },
      ],
    };
    const report = compare(readResults(join(folder, 'results')), list, [SPEC_A, SPEC_B]);
    expect(report.total).toBe(3);
    expect(report.knownFailures.map((test) => [test.name, test.cause])).toEqual([['Suite known', 'decided']]);
    expect(report.newFailures.map((test) => test.name)).toEqual(['Suite new']);
    expect(report.passedKnown.map((entry) => entry.test)).toEqual(['Suite fixed']);
    expect(report.notRun.map((entry) => entry.test)).toEqual(['Suite renamed']);
    expect(report.missingSpecs).toEqual([SPEC_B]);
  });
});

describe('toList', () => {
  it('keeps the entries that still fail, adds new failures to analyze with their first line and drops the rest, in order', () => {
    const folder = workspace({
      specs: [],
      results: {
        'b.xml': junit(SPEC_B, [{ name: 'Suite later', status: 'failed', message: 'expected 5 to equal 6\nmore lines' }]),
        'a.xml': junit(SPEC_A, [{ name: 'Suite known', status: 'failed', message: 'expected 1 to equal 2' }, { name: 'Suite fixed' }]),
      },
    });
    const list = {
      causes: { decided: 'The guide decides otherwise.' },
      tests: [
        { spec: SPEC_A, test: 'Suite known', cause: 'decided', note: 'kept as written' },
        { spec: SPEC_A, test: 'Suite fixed', cause: 'decided' },
      ],
    };
    const next = toList(readResults(join(folder, 'results')), list);
    expect(next.tests).toEqual([
      { spec: SPEC_A, test: 'Suite known', cause: 'decided', note: 'kept as written' },
      { spec: SPEC_B, test: 'Suite later', cause: TO_ANALYZE, note: 'expected 5 to equal 6' },
    ]);
    expect(Object.keys(next.causes).sort()).toEqual(['decided', TO_ANALYZE]);
    expect(validateList(next)).toEqual([]);
  });
});

describe('validateList', () => {
  it('reports a test with an unknown cause and a test that is listed twice', () => {
    const problems = validateList({
      causes: { decided: 'The guide decides otherwise.' },
      tests: [
        { spec: SPEC_A, test: 'Suite one', cause: 'decided' },
        { spec: SPEC_A, test: 'Suite one', cause: 'decided' },
        { spec: SPEC_A, test: 'Suite two', cause: 'unknown' },
      ],
    });
    expect(problems).toEqual([`${SPEC_A} > Suite one is listed twice`, `${SPEC_A} > Suite two has the unknown cause "unknown"`]);
  });
});

describe('formatSummary', () => {
  it('escapes backslashes before pipes, so a title or a cause cannot break the Markdown of the summary', () => {
    const report = {
      total: 2,
      knownFailures: [{ spec: SPEC_A, name: 'Suite known', status: 'failed', message: '', cause: 'decided' }],
      newFailures: [{ spec: SPEC_A, name: 'Suite reads a \\| b', status: 'failed', message: 'x' }],
      passedKnown: [],
      notRun: [],
      missingSpecs: [],
    };
    const summary = formatSummary(report, { causes: { decided: 'one \\| two' } }, 'legacy (chrome)');
    expect(summary).toContain(`- ${SPEC_A} > Suite reads a \\\\\\| b: x`);
    expect(summary).toContain('| `decided` | 1 | one \\\\\\| two |');
  });
});

describe('run', () => {
  it('passes when only known failures fail and writes the counts and the causes to the job summary', () => {
    const folder = workspace({
      specs: [SPEC_A],
      results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite known', status: 'failed', message: 'expected 1 to equal 2' }, { name: 'Suite passes' }]) },
      list: LIST,
    });
    const { code, lines, summary } = runIn(folder, CHECK);
    expect(code).toBe(0);
    expect(lines.filter((line) => line.startsWith('::'))).toEqual([]);
    expect(summary).toContain('## Known failures: legacy (chrome) ✅');
    expect(summary).toContain('| Known failures that failed | 1 |');
    expect(summary).toContain('| `decided` | 1 | The guide decides otherwise. |');
  });

  it('fails on a failed test that is not on the list and names it', () => {
    const folder = workspace({
      specs: [SPEC_A],
      results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite known', status: 'failed', message: 'x' }, { name: 'Suite new', status: 'failed', message: 'expected 3 to equal 4' }]) },
      list: LIST,
    });
    const { code, lines, summary } = runIn(folder, CHECK);
    expect(code).toBe(1);
    expect(lines).toContain(`::error title=New failure (legacy (chrome))::${SPEC_A} > Suite new%0Aexpected 3 to equal 4`);
    expect(summary).toContain(`- ${SPEC_A} > Suite new: expected 3 to equal 4`);
  });

  it('fails on a spec file without results, as after a Cypress crash', () => {
    const folder = workspace({
      specs: [SPEC_A, SPEC_B],
      results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite known', status: 'failed', message: 'x' }]) },
      list: LIST,
    });
    const { code, lines } = runIn(folder, CHECK);
    expect(code).toBe(1);
    expect(lines).toContain(`::error title=No results (legacy (chrome))::${SPEC_B} has no junit result, so the Cypress run did not finish it`);
  });

  it('warns, and passes, when a listed test passes', () => {
    const folder = workspace({ specs: [SPEC_A], results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite known' }]) }, list: LIST });
    const { code, lines } = runIn(folder, CHECK);
    expect(code).toBe(0);
    expect(lines).toContain(`::warning title=Known failure passed (legacy (chrome))::${SPEC_A} > Suite known passed; remove it from list.json`);
  });

  it('fails when the list is missing or names an unknown cause', () => {
    const missing = workspace({ specs: [SPEC_A], results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite passes' }]) } });
    expect(runIn(missing, CHECK).code).toBe(1);
    const invalid = workspace({
      specs: [SPEC_A],
      results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite passes' }]) },
      list: { causes: {}, tests: [{ spec: SPEC_A, test: 'Suite passes', cause: 'decided' }] },
    });
    expect(runIn(invalid, CHECK).code).toBe(1);
  });

  it('writes the list of the current failures with --write', () => {
    const folder = workspace({
      specs: [SPEC_A],
      results: { 'a.xml': junit(SPEC_A, [{ name: 'Suite known', status: 'failed', message: 'x' }, { name: 'Suite new', status: 'failed', message: 'expected 3 to equal 4' }]) },
      list: LIST,
    });
    expect(runIn(folder, ['--write', 'list.json', '--results', 'results']).code).toBe(0);
    const written = JSON.parse(readFileSync(join(folder, 'list.json'), 'utf8'));
    expect(written.tests).toEqual([
      { spec: SPEC_A, test: 'Suite known', cause: 'decided' },
      { spec: SPEC_A, test: 'Suite new', cause: TO_ANALYZE, note: 'expected 3 to equal 4' },
    ]);
  });
});
