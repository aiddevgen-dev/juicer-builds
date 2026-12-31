// The automatic build: what it decides for the newest commit of the source branch, and what it
// then does. No network here: `gh` is a stand-in that answers from a list and records what was asked.
//
// Run: node --test tools/auto-build.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, labelOf, main, TRIES } from './auto-build.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const OTHER = 'fedcba9876543210fedcba9876543210fedcba98';
const BRANCH = 'other-systems';
const title = (sha = SHA, builds = 'all') => `${labelOf(BRANCH, sha)} / ${builds}`;
const run = (displayTitle, status, conclusion, number = 1) => ({ displayTitle, status, conclusion: conclusion ?? '', url: `https://example.invalid/runs/${number}` });

// ---------------------------------------------------------------- the decision
test('the title of an automatic run names the branch and the start of the commit', () => {
  assert.equal(labelOf(BRANCH, SHA), 'automatic other-systems@0123456789ab');
});

test('a commit no automatic run has built yet is built', () => {
  const made = decide({ branch: BRANCH, sha: SHA, runs: [] });
  assert.equal(made.start, true);
  assert.equal(made.text, 'other-systems is at 0123456789ab, which no automatic run has built yet. Started a build of all systems. Nothing is published.');
});

test('runs started by hand and automatic runs of other commits do not count', () => {
  const runs = [run('other-systems / all', 'completed', 'success'), run(title(OTHER), 'completed', 'success'), run(title(SHA, 'macos-arm64'), 'completed', 'success')];
  assert.equal(decide({ branch: BRANCH, sha: SHA, runs }).start, true);
});

test('a commit that is being built is left alone', () => {
  for (const status of ['queued', 'in_progress', 'requested', 'waiting', 'pending']) {
    const made = decide({ branch: BRANCH, sha: SHA, runs: [run(title(), status, null, 7)] });
    assert.equal(made.start, false, status);
    assert.equal(made.text, 'other-systems is at 0123456789ab, which is being built now: https://example.invalid/runs/7');
  }
});

test('a commit whose build passed is not built again', () => {
  const made = decide({ branch: BRANCH, sha: SHA, runs: [run(title(), 'completed', 'failure', 3), run(title(), 'completed', 'success', 4)] });
  assert.equal(made.start, false);
  assert.equal(made.text, 'other-systems is at 0123456789ab, which is built already; every check passed: https://example.invalid/runs/4');
});

test('a build that did not pass is tried once more, in case a GitHub machine was missing', () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'startup_failure']) {
    const made = decide({ branch: BRANCH, sha: SHA, runs: [run(title(), 'completed', conclusion, 5)] });
    assert.equal(made.start, true, conclusion);
    assert.equal(made.text, 'other-systems is at 0123456789ab. Its automatic build did not pass (https://example.invalid/runs/5). Started it once more. Nothing is published.');
  }
});

test('after that it stops until the branch changes', () => {
  assert.equal(TRIES, 2);
  // Newest first, as GitHub lists them.
  const made = decide({ branch: BRANCH, sha: SHA, runs: [run(title(), 'completed', 'failure', 9), run(title(), 'completed', 'cancelled', 8)] });
  assert.equal(made.start, false);
  assert.equal(made.text, 'other-systems is at 0123456789ab. It was built 2 times and did not pass; the last try: https://example.invalid/runs/9. Nothing more is started until the branch changes. To try again, start a run by hand.');
});

// ---------------------------------------------------------------- what it does
/** A stand-in `gh`: `tip` is what the source answers (or an Error), `runs` the list of runs. */
function world({ tip = SHA, runs = [] } = {}) {
  const calls = [];
  const gh = async (args, { token }) => {
    calls.push({ args, token });
    if (args[0] === 'api') { if (tip instanceof Error) throw tip; return `${tip}\n`; }
    if (args[0] === 'run' && args[1] === 'list') return JSON.stringify(runs);
    if (args[0] === 'workflow' && args[1] === 'run') return '';
    throw new Error(`unexpected: gh ${args.join(' ')}`);
  };
  const said = [];
  const env = { SOURCE_REPO: 'someone/source', SOURCE_BRANCH: BRANCH, SOURCE_TOKEN: 'source-key', GH_TOKEN: 'own-key', GH_REPO: 'someone/builds', BUILD_REF: 'main' };
  return { calls, gh, said, env, say: (line) => said.push(line) };
}
const started = (calls) => calls.filter((call) => call.args[0] === 'workflow');

test('it reads the branch with the key for the source and nothing else with it', async () => {
  const w = world();
  assert.equal(await main(w), 0);
  const withSourceKey = w.calls.filter((call) => call.token === 'source-key');
  assert.deepEqual(withSourceKey.map((call) => call.args), [['api', 'repos/someone/source/commits/other-systems', '--jq', '.sha']]);
  assert.ok(w.calls.filter((call) => call.args[0] !== 'api').every((call) => call.token === 'own-key'));
});

test('a new commit starts one build of all systems, of that branch, without publishing', async () => {
  const w = world();
  assert.equal(await main(w), 0);
  assert.deepEqual(started(w.calls).map((call) => call.args), [[
    'workflow', 'run', 'juicer-builds.yml', '--repo', 'someone/builds', '--ref', 'main',
    '-f', 'source_ref=other-systems', '-f', 'builds=all', '-f', 'publish=false', '-f', 'label=automatic other-systems@0123456789ab',
  ]]);
  assert.match(w.said.at(-1), /Started a build of all systems\. Nothing is published\.$/);
});

// A build that is told a commit id prints that commit's title line in its log, and the log of
// this repository is public. Told a branch name, it prints only the id.
test('the build is told the branch, never the commit id', async () => {
  const w = world();
  await main(w);
  const sent = started(w.calls)[0].args.filter((arg) => arg.startsWith('source_ref='));
  assert.deepEqual(sent, ['source_ref=other-systems']);
  assert.ok(started(w.calls)[0].args.every((arg) => !arg.includes(SHA)), 'the whole commit id is passed nowhere');
});

test('a commit that is built already starts nothing', async () => {
  const w = world({ runs: [run(title(), 'completed', 'success')] });
  assert.equal(await main(w), 0);
  assert.deepEqual(started(w.calls), []);
});

test('with "only say" it starts nothing and says what it would do', async () => {
  const w = world();
  w.env.ONLY_SAY = 'true';
  assert.equal(await main(w), 0);
  assert.deepEqual(started(w.calls), []);
  assert.equal(w.said.at(-1), 'other-systems is at 0123456789ab, which no automatic run has built yet. A build would be started now; this check was asked only to say so.');
});

test('a branch name with a slash is asked for as one name', async () => {
  const w = world();
  w.env.SOURCE_BRANCH = 'feature/new thing';
  await main(w);
  assert.equal(w.calls[0].args[1], 'repos/someone/source/commits/feature%2Fnew%20thing');
});

test('without the key for the source it stops and says which secret is missing', async () => {
  const w = world();
  w.env.SOURCE_TOKEN = '';
  assert.equal(await main(w), 1);
  assert.deepEqual(w.calls, []);
  assert.equal(w.said.at(-1), '::error::The secret JUICER_SOURCE_TOKEN is not set in this repository (see README.md).');
});

test('when the source cannot be read it stops, starts nothing and says what to look at', async () => {
  const w = world({ tip: new Error('gh: Not Found (HTTP 404)') });
  assert.equal(await main(w), 1);
  assert.deepEqual(started(w.calls), []);
  assert.equal(w.said.at(-1), '::error::Could not read the branch other-systems of the Juicer source. Either the secret JUICER_SOURCE_TOKEN is no longer valid, or the branch does not exist (see README.md).');
});

test('an answer that is not a commit id starts nothing', async () => {
  const w = world({ tip: 'not a commit id' });
  assert.equal(await main(w), 1);
  assert.deepEqual(started(w.calls), []);
});
