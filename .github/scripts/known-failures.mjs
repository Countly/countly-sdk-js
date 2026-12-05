// Compares the Cypress junit results of one suite with its list of known failures. The job fails on a failed test
// that is not on the list and on a spec file without results; a listed test that passes or does not run is a warning.
// Usage: node known-failures.mjs --list <list.json> --specs <e2e folder> [--results results] [--label <text>]
// With --write <list.json> it writes the list of the current failures instead: listed tests keep their cause, and
// new failures get the cause to-analyze with the first line of their failure as the note.
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TO_ANALYZE = 'to-analyze';
const TO_ANALYZE_TEXT = 'Not analyzed yet; the note is the first line of the failure.';
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const START_TAG = /<(testsuite|testcase)((?:\s+[^\s=>/]+="[^"]*")*)\s*(\/?)>/g;
const ISSUE_TAG = /<(failure|error|skipped)((?:\s+[^\s=>/]+="[^"]*")*)\s*\/?>/;
const STATUS_RANK = { skipped: 0, passed: 1, failed: 2 };

/**
 * Decodes the XML entities of an attribute value.
 * @param {string} text - the raw attribute value
 * @returns {string} the decoded value
 */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, entity) => {
    if (entity[0] !== '#') {
      return NAMED_ENTITIES[entity];
    }
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/**
 * Reads the attributes of a start tag.
 * @param {string} text - the attribute part of the tag
 * @returns {Record<string, string>} the decoded attributes by name
 */
function attributes(text) {
  const result = {};
  for (const match of text.matchAll(/([^\s=]+)="([^"]*)"/g)) {
    result[match[1]] = decodeEntities(match[2]);
  }
  return result;
}

/**
 * Reads one junit file of the Cypress junit reporter: the spec file of its root suite and every test case.
 * @param {string} xml - the content of the junit file
 * @returns {{ spec: string | null, tests: { name: string, status: string, message: string }[] }} the spec and its tests
 */
export function parseJunit(xml) {
  const text = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const tests = [];
  let spec = null;
  const tags = new RegExp(START_TAG.source, 'g');
  let match;
  while ((match = tags.exec(text))) {
    const attrs = attributes(match[2]);
    if (match[1] === 'testsuite') {
      if (spec === null && attrs.file) {
        spec = attrs.file;
      }
      continue;
    }
    let body = '';
    if (!match[3]) {
      const end = text.indexOf('</testcase>', tags.lastIndex);
      body = text.slice(tags.lastIndex, end === -1 ? text.length : end);
      tags.lastIndex = end === -1 ? text.length : end + '</testcase>'.length;
    }
    const issue = ISSUE_TAG.exec(body);
    let status = 'passed';
    let message = '';
    if (issue && issue[1] === 'skipped') {
      status = 'skipped';
    } else if (issue) {
      status = 'failed';
      message = attributes(issue[2]).message || '';
    }
    tests.push({ name: attrs.name || '', status, message });
  }
  return { spec, tests };
}

/**
 * Makes the key of a test: its spec file and its full title.
 * @param {string} spec - the spec file
 * @param {string} name - the full test title
 * @returns {string} the key
 */
function key(spec, name) {
  return spec + '\u0000' + name;
}

/**
 * Reads every junit file of a results folder. A title that occurs twice in a spec counts as failed when one fails.
 * @param {string} dir - the results folder
 * @returns {{ specs: Set<string>, tests: Map<string, { spec: string, name: string, status: string, message: string }> }} the spec files and the test results by key
 */
export function readResults(dir) {
  const specs = new Set();
  const tests = new Map();
  if (!existsSync(dir)) {
    return { specs, tests };
  }
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.xml')).sort()) {
    const result = parseJunit(readFileSync(join(dir, file), 'utf8'));
    const spec = result.spec || file;
    specs.add(spec);
    for (const test of result.tests) {
      const testKey = key(spec, test.name);
      const seen = tests.get(testKey);
      if (!seen || STATUS_RANK[test.status] > STATUS_RANK[seen.status]) {
        tests.set(testKey, { spec, ...test });
      }
    }
  }
  return { specs, tests };
}

/**
 * Lists the spec files of a folder the way the junit files name them: paths from the working folder, with slashes.
 * @param {string} dir - the spec folder
 * @param {string} cwd - the working folder of the Cypress run
 * @returns {string[]} the spec files, sorted
 */
export function listSpecFiles(dir, cwd) {
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.name.endsWith('.cy.js')) {
        found.push(relative(cwd, path).split(sep).join('/'));
      }
    }
  };
  walk(resolve(cwd, dir));
  return found.sort();
}

/**
 * Checks that every listed test has a known cause and occurs only once.
 * @param {{ causes: Record<string, string>, tests: { spec: string, test: string, cause: string }[] }} list - the known failures
 * @returns {string[]} the problems, empty when the list is valid
 */
export function validateList(list) {
  const problems = [];
  if (!list || typeof list.causes !== 'object' || !Array.isArray(list.tests)) {
    return ['the list needs a "causes" object and a "tests" array'];
  }
  const seen = new Set();
  for (const entry of list.tests) {
    const label = entry.spec + ' > ' + entry.test;
    if (!Object.prototype.hasOwnProperty.call(list.causes, entry.cause)) {
      problems.push(label + ' has the unknown cause "' + entry.cause + '"');
    }
    if (seen.has(key(entry.spec, entry.test))) {
      problems.push(label + ' is listed twice');
    }
    seen.add(key(entry.spec, entry.test));
  }
  return problems;
}

/**
 * Compares the results with the list of known failures.
 * @param {{ specs: Set<string>, tests: Map<string, object> }} results - the results of readResults
 * @param {{ causes: Record<string, string>, tests: { spec: string, test: string, cause: string }[] }} list - the known failures
 * @param {string[]} specFiles - the spec files the run had to cover
 * @returns {{ total: number, newFailures: object[], knownFailures: object[], passedKnown: object[], notRun: object[], missingSpecs: string[] }} the comparison
 */
export function compare(results, list, specFiles) {
  const known = new Map(list.tests.map((entry) => [key(entry.spec, entry.test), entry]));
  const newFailures = [];
  const knownFailures = [];
  for (const test of results.tests.values()) {
    if (test.status !== 'failed') {
      continue;
    }
    const entry = known.get(key(test.spec, test.name));
    if (entry) {
      knownFailures.push({ ...test, cause: entry.cause });
    } else {
      newFailures.push(test);
    }
  }
  const passedKnown = [];
  const notRun = [];
  for (const entry of list.tests) {
    const test = results.tests.get(key(entry.spec, entry.test));
    if (!test || test.status === 'skipped') {
      notRun.push(entry);
    } else if (test.status === 'passed') {
      passedKnown.push(entry);
    }
  }
  const missingSpecs = specFiles.filter((spec) => !results.specs.has(spec));
  return { total: results.tests.size, newFailures, knownFailures, passedKnown, notRun, missingSpecs };
}

/**
 * Takes the first line of a failure message, shortened for a note or an annotation.
 * @param {string} message - the failure message
 * @returns {string} the first line, at most 200 characters
 */
function firstLine(message) {
  const line = String(message || '').split('\n')[0].trim();
  return line.length > 200 ? line.slice(0, 199) + '…' : line;
}

/**
 * Orders two strings by their code units, the same on every machine.
 * @param {string} a - the first string
 * @param {string} b - the second string
 * @returns {number} the order
 */
function byCodeUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Makes the list of known failures from the current results. Listed tests that still fail keep their entry, new
 * failures get the cause to-analyze with the first line of their failure as the note, and other entries go away.
 * @param {{ tests: Map<string, object> }} results - the results of readResults
 * @param {{ causes: Record<string, string>, tests: object[] }} list - the current list
 * @returns {{ causes: Record<string, string>, tests: object[] }} the new list
 */
export function toList(results, list) {
  const known = new Map(list.tests.map((entry) => [key(entry.spec, entry.test), entry]));
  const tests = [];
  for (const test of results.tests.values()) {
    if (test.status !== 'failed') {
      continue;
    }
    const entry = known.get(key(test.spec, test.name));
    tests.push(entry ? { ...entry } : { spec: test.spec, test: test.name, cause: TO_ANALYZE, note: firstLine(test.message) });
  }
  tests.sort((a, b) => byCodeUnits(a.spec, b.spec) || byCodeUnits(a.test, b.test));
  return { causes: { [TO_ANALYZE]: TO_ANALYZE_TEXT, ...list.causes }, tests };
}

/**
 * Escapes a value for a GitHub workflow command; properties also escape the separators of the property list.
 * @param {string} text - the value
 * @param {boolean} property - whether the value is a property, such as the title
 * @returns {string} the escaped value
 */
function escapeCommand(text, property) {
  const data = String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  return property ? data.replace(/:/g, '%3A').replace(/,/g, '%2C') : data;
}

/**
 * Makes the GitHub annotations of a comparison: errors for new failures and missing results, warnings for listed
 * tests that passed or did not run.
 * @param {ReturnType<typeof compare>} report - the comparison
 * @param {string} label - the suite and browser, for the titles
 * @param {string} listPath - the list file, for the warnings
 * @returns {string[]} the workflow commands
 */
export function formatAnnotations(report, label, listPath) {
  const commands = [];
  const add = (level, title, message) => commands.push('::' + level + ' title=' + escapeCommand(title + ' (' + label + ')', true) + '::' + escapeCommand(message, false));
  for (const test of report.newFailures) {
    add('error', 'New failure', test.spec + ' > ' + test.name + '\n' + firstLine(test.message));
  }
  for (const spec of report.missingSpecs) {
    add('error', 'No results', spec + ' has no junit result, so the Cypress run did not finish it');
  }
  for (const entry of report.passedKnown) {
    add('warning', 'Known failure passed', entry.spec + ' > ' + entry.test + ' passed; remove it from ' + listPath);
  }
  for (const entry of report.notRun) {
    add('warning', 'Known failure did not run', entry.spec + ' > ' + entry.test + ' has no result; remove or rename it in ' + listPath);
  }
  return commands;
}

/**
 * Escapes text for a cell of a Markdown table.
 * @param {string} text - the text
 * @returns {string} the escaped text
 */
function cell(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/**
 * Makes the Markdown of the job summary: the counts, the known failures by cause and every new failure.
 * @param {ReturnType<typeof compare>} report - the comparison
 * @param {{ causes: Record<string, string> }} list - the known failures, for the cause descriptions
 * @param {string} label - the suite and browser
 * @returns {string} the Markdown
 */
export function formatSummary(report, list, label) {
  const passed = report.newFailures.length === 0 && report.missingSpecs.length === 0;
  const lines = ['## Known failures: ' + label + (passed ? ' ✅' : ' ❌'), '', '| Result | Tests |', '|---|---|'];
  lines.push('| Tests in the results | ' + report.total + ' |');
  lines.push('| Known failures that failed | ' + report.knownFailures.length + ' |');
  lines.push('| New failures | ' + report.newFailures.length + ' |');
  lines.push('| Spec files without results | ' + report.missingSpecs.length + ' |');
  lines.push('| Known failures that passed | ' + report.passedKnown.length + ' |');
  lines.push('| Known failures that did not run | ' + report.notRun.length + ' |');
  const byCause = new Map();
  for (const test of report.knownFailures) {
    byCause.set(test.cause, (byCause.get(test.cause) || 0) + 1);
  }
  if (byCause.size) {
    lines.push('', '| Cause | Failed | Description |', '|---|---|---|');
    for (const [cause, count] of [...byCause.entries()].sort((a, b) => b[1] - a[1] || byCodeUnits(a[0], b[0]))) {
      lines.push('| `' + cause + '` | ' + count + ' | ' + cell(list.causes[cause] || '') + ' |');
    }
  }
  const sections = [
    ['New failures', report.newFailures.map((test) => test.spec + ' > ' + test.name + ': ' + firstLine(test.message))],
    ['Spec files without results', report.missingSpecs],
    ['Known failures that passed', report.passedKnown.map((entry) => entry.spec + ' > ' + entry.test)],
    ['Known failures that did not run', report.notRun.map((entry) => entry.spec + ' > ' + entry.test)],
  ];
  for (const [title, items] of sections) {
    if (items.length) {
      lines.push('', '<details' + (title === 'New failures' ? ' open' : '') + '><summary>' + title + ' (' + items.length + ')</summary>', '');
      items.forEach((item) => lines.push('- ' + cell(item)));
      lines.push('', '</details>');
    }
  }
  return lines.join('\n') + '\n';
}

/**
 * Reads the command line options.
 * @param {string[]} argv - the arguments after the script name
 * @returns {Record<string, string>} the options by name
 */
function parseArgs(argv) {
  const options = { results: 'results' };
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) {
      throw new Error('unexpected argument ' + argv[i]);
    }
    options[argv[i].slice(2)] = argv[i + 1];
  }
  return options;
}

/**
 * Runs the check, or writes the list with --write.
 * @param {string[]} argv - the arguments after the script name
 * @param {{ cwd?: string, env?: Record<string, string | undefined>, log?: (line: string) => void }} io - the working folder, the environment and the output
 * @returns {number} the exit code: 1 for a new failure, a spec file without results or an invalid list
 */
export function run(argv, io = {}) {
  const cwd = io.cwd || process.cwd();
  const env = io.env || process.env;
  const log = io.log || ((line) => process.stdout.write(line + '\n'));
  const options = parseArgs(argv);
  if (!options.list && !options.write) {
    throw new Error('--list or --write is required');
  }
  const listPath = resolve(cwd, options.list || options.write);
  const exists = existsSync(listPath);
  if (!exists && !options.write) {
    log('::error title=Known failures::' + escapeCommand('the list ' + options.list + ' does not exist', false));
    return 1;
  }
  const list = exists ? JSON.parse(readFileSync(listPath, 'utf8')) : { causes: {}, tests: [] };
  const problems = validateList(list);
  if (problems.length) {
    problems.forEach((problem) => log('::error title=Known failures::' + escapeCommand(problem, false)));
    return 1;
  }
  const results = readResults(resolve(cwd, options.results));
  if (options.write) {
    const next = toList(results, list);
    writeFileSync(resolve(cwd, options.write), JSON.stringify(next, null, 2) + '\n');
    log('wrote ' + next.tests.length + ' known failures to ' + options.write);
    return 0;
  }
  if (!options.specs) {
    throw new Error('--specs is required');
  }
  const report = compare(results, list, listSpecFiles(options.specs, cwd));
  const label = options.label || options.list;
  formatAnnotations(report, label, options.list).forEach((command) => log(command));
  log(report.total + ' tests, ' + report.knownFailures.length + ' known failures, ' + report.newFailures.length + ' new failures, ' + report.missingSpecs.length + ' spec files without results, ' + report.passedKnown.length + ' known failures passed, ' + report.notRun.length + ' did not run');
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, formatSummary(report, list, label));
  }
  return report.newFailures.length || report.missingSpecs.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = run(process.argv.slice(2));
}
