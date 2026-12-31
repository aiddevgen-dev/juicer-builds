// The automatic build: what it decides for the newest commit of the source branch, and what it
// then does. No network here: `gh` is a stand-in that answers from a list and records what was asked.
//
// Run: node --test tools/auto-build.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, labelOf, main, SETS } from './auto-build.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const OTHER = 'fedcba9876543210fedcba9876543210fedcba98';
const BRANCH = 'other-systems';
const FOUR = 'windows-x64 linux-x64 linux-arm64 macos-x64';
const MAC = 'macos-arm64';
const title = (builds, sha = SHA) => `${labelOf(BRANCH, sha)} / ${builds}`;
const run = (displayTitle, status, conclusion, number = 1) => ({ displayTitle, status, conclusion: conclusion ?? '', url: `https://example.invalid/runs/${number}` });
const ask = (runs, builds = FOUR, tries = 2) => decide({ branch: BRANCH, sha: SHA, runs, builds, tries });

// ---------------------------------------------------------------- the two runs per commit
test('each commit gets two runs: four systems together, and the Apple-processor Mac on its own', () => {
  // GitHub often has no free machine for that Mac. On its own, its missing machine does not make
  // the other four look failed, and it can be tried more often.
  assert.deepEqual(SETS, [{ builds: FOUR, tries: 2 }, { builds: MAC, tries: 6 }]);
});

test('together the two runs cover every system the build knows, each once', () => {
  const all = SETS.flatMap((set) => set.builds.split(' ')).sort();
  assert.deepEqual(all, ['linux-arm64', 'linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64']);
});

// ---------------------------------------------------------------- the decision for one run
test('the title of an automatic run names the branch and the start of the commit', () => {
  assert.equal(labelOf(BRANCH, SHA), 'automatic other-systems@0123456789ab');
});

test('systems no automatic run has built yet at this commit are built', () => {
  const made = ask([]);
  assert.equal(made.start, true);
  assert.equal(made.text, `other-systems is at 0123456789ab: no automatic run has built ${FOUR} yet. Started that build. Nothing is published.`);
});

test('runs started by hand, runs of other commits and runs of other systems do not count', () => {
  const runs = [run(`other-systems / ${FOUR}`, 'completed', 'success'), run(title(FOUR, OTHER), 'completed', 'success'), run(title(MAC), 'completed', 'success'), run(title('all'), 'completed', 'success')];
  assert.equal(ask(runs).start, true);
});

test('systems that are being built are left alone', () => {
  for (const status of ['queued', 'in_progress', 'requested', 'waiting', 'pending']) {
    const made = ask([run(title(MAC), status, null, 7)], MAC, 6);
    assert.equal(made.start, false, status);
    assert.equal(made.text, 'other-systems is at 0123456789ab: macos-arm64 is being built now: https://example.invalid/runs/7');
  }
});

test('systems whose build passed are not built again', () => {
  const made = ask([run(title(FOUR), 'completed', 'failure', 3), run(title(FOUR), 'completed', 'success', 4)]);
  assert.equal(made.start, false);
  assert.equal(made.text, `other-systems is at 0123456789ab: ${FOUR} is built already, and every check passed: https://example.invalid/runs/4`);
});

test('a build that did not pass is tried again, and the line counts the tries', () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'startup_failure']) {
    const made = ask([run(title(MAC), 'completed', conclusion, 5)], MAC, 6);
    assert.equal(made.start, true, conclusion);
    assert.equal(made.text, 'other-systems is at 0123456789ab: the automatic build of macos-arm64 did not pass (https://example.invalid/runs/5). Started it again, try 2 of 6. Nothing is published.');
  }
});

test('after the last try it stops until the branch changes', () => {
  // Newest first, as GitHub lists them.
  const made = ask([run(title(FOUR), 'completed', 'failure', 9), run(title(FOUR), 'completed', 'cancelled', 8)]);
  assert.equal(made.start, false);
  assert.equal(made.text, `other-systems is at 0123456789ab: ${FOUR} was built 2 times and did not pass; the last try: https://example.invalid/runs/9. Nothing more is started until the branch changes. To try again, start a run by hand.`);
});

test('the Apple-processor Mac gets more tries than the other four', () => {
  const failed = (count) => Array.from({ length: count }, (_, at) => run(title(MAC), 'completed', 'cancelled', at));
  assert.equal(ask(failed(5), MAC, 6).start, true);
  assert.equal(ask(failed(6), MAC, 6).start, false);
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
const started = (calls) => calls.filter((call) => call.args[0] === 'workflow').map((call) => call.args);
const startOf = (builds) => [
  'workflow', 'run', 'juicer-builds.yml', '--repo', 'someone/builds', '--ref', 'main',
  '-f', 'source_ref=other-systems', '-f', `builds=${builds}`, '-f', 'publish=false', '-f', 'label=automatic other-systems@0123456789ab',
];

test('it reads the branch with the key for the source and nothing else with it', async () => {
  const w = world();
  assert.equal(await main(w), 0);
  const withSourceKey = w.calls.filter((call) => call.token === 'source-key');
  assert.deepEqual(withSourceKey.map((call) => call.args), [['api', 'repos/someone/source/commits/other-systems', '--jq', '.sha']]);
  assert.ok(w.calls.filter((call) => call.args[0] !== 'api').every((call) => call.token === 'own-key'));
});

test('a new commit starts both runs, of that branch, without publishing', async () => {
  const w = world();
  assert.equal(await main(w), 0);
  assert.deepEqual(started(w.calls), [startOf(FOUR), startOf(MAC)]);
  assert.equal(w.said.length, 2);
  assert.ok(w.said.every((line) => line.endsWith('Started that build. Nothing is published.')));
});

// A build that is told a commit id prints that commit's title line in its log, and the log of
// this repository is public. Told a branch name, it prints only the id.
test('a build is told the branch, never the commit id', async () => {
  const w = world();
  await main(w);
  for (const args of started(w.calls)) {
    assert.deepEqual(args.filter((arg) => arg.startsWith('source_ref=')), ['source_ref=other-systems']);
    assert.ok(args.every((arg) => !arg.includes(SHA)), 'the whole commit id is passed nowhere');
  }
});

test('only what is missing is started: the four passed, the Mac did not get a machine', async () => {
  const w = world({ runs: [run(title(MAC), 'completed', 'cancelled', 2), run(title(FOUR), 'completed', 'success', 1)] });
  assert.equal(await main(w), 0);
  assert.deepEqual(started(w.calls), [startOf(MAC)]);
  assert.deepEqual(w.said, [
    `other-systems is at 0123456789ab: ${FOUR} is built already, and every check passed: https://example.invalid/runs/1`,
    'other-systems is at 0123456789ab: the automatic build of macos-arm64 did not pass (https://example.invalid/runs/2). Started it again, try 2 of 6. Nothing is published.',
  ]);
});

test('a commit that is built already starts nothing', async () => {
  const w = world({ runs: [run(title(FOUR), 'completed', 'success'), run(title(MAC), 'completed', 'success')] });
  assert.equal(await main(w), 0);
  assert.deepEqual(started(w.calls), []);
});

test('with "only say" it starts nothing and says what it would do', async () => {
  const w = world({ runs: [run(title(MAC), 'completed', 'failure', 2)] });
  w.env.ONLY_SAY = 'true';
  assert.equal(await main(w), 0);
  assert.deepEqual(started(w.calls), []);
  assert.deepEqual(w.said, [
    `other-systems is at 0123456789ab: ${FOUR} would be built now. This look was asked only to say so.`,
    'other-systems is at 0123456789ab: macos-arm64 would be built again now. This look was asked only to say so.',
  ]);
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
