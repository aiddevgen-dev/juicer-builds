// The automatic build. Looks at the newest commit of the Juicer source branch and, when no
// automatic run has built that commit yet, starts "Juicer builds" for all systems on that branch.
// It never publishes: putting files on the release stays a run started by hand with "publish" ticked.
//
// The started run is told the branch, never the commit id. A run that is told a commit id prints
// that commit's title line in its log, and this repository's logs are public; told a branch, it
// prints only the id. If the branch moves in the seconds between the look and the build, the run
// builds the newer commit under the older one's title, and the next look builds the newer one again.
//
// What counts as "built" is read from the list of runs: an automatic run carries the branch and the
// start of the commit in its title ("automatic <branch>@<commit> / all"). Nothing else is stored.
//
// Settings, all from the environment:
//   SOURCE_REPO     the source repository, as owner/name
//   SOURCE_BRANCH   the branch to follow
//   SOURCE_TOKEN    the key for the source; used for one request, the newest commit of that branch
//   GH_TOKEN        this repository's own token, for the list of runs and for starting one
//   GH_REPO         this repository, as owner/name
//   BUILD_REF       the branch of this repository whose build steps the started run uses
//   ONLY_SAY        "true": start nothing, only say what would be done
//
// Only the commit's id is read from the source, and only its first 12 characters are printed.
import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** How often one commit is built automatically before a person has to look. */
export const TRIES = 2;
const WORKFLOW = 'juicer-builds.yml';
const BUILDS = 'all';

const short = (sha) => sha.slice(0, 12);
/** The title an automatic run of `sha` carries, before " / <systems>". */
export const labelOf = (branch, sha) => `automatic ${branch}@${short(sha)}`;

/**
 * What to do about commit `sha`, the newest of `branch`. `runs`: the runs of "Juicer builds",
 * newest first, each `{displayTitle, status, conclusion, url}`.
 * @returns `{start, text, again}`: whether to start a build, the line that says why, and whether
 *   this would be the second try.
 */
export function decide({ branch, sha, runs }) {
  const title = `${labelOf(branch, sha)} / ${BUILDS}`;
  const mine = runs.filter((run) => run.displayTitle === title);
  const at = `${branch} is at ${short(sha)}`;
  const going = mine.find((run) => run.status !== 'completed');
  if (going) return { start: false, text: `${at}, which is being built now: ${going.url}` };
  const passed = mine.find((run) => run.conclusion === 'success');
  if (passed) return { start: false, text: `${at}, which is built already; every check passed: ${passed.url}` };
  if (mine.length >= TRIES) {
    return { start: false, text: `${at}. It was built ${mine.length} times and did not pass; the last try: ${mine[0].url}. Nothing more is started until the branch changes. To try again, start a run by hand.` };
  }
  if (mine.length > 0) return { start: true, again: true, text: `${at}. Its automatic build did not pass (${mine[0].url}). Started it once more. Nothing is published.` };
  return { start: true, text: `${at}, which no automatic run has built yet. Started a build of all systems. Nothing is published.` };
}

/**
 * One check. `gh(args, {token})` runs the GitHub command-line tool with that token and resolves
 * what it printed; `say(line)` prints a line.
 * @returns the exit code: 0, or 1 when the source could not be read.
 */
export async function main({ env, gh, say }) {
  const { SOURCE_REPO: source, SOURCE_BRANCH: branch, SOURCE_TOKEN: sourceToken, GH_TOKEN: token, GH_REPO: repo, BUILD_REF: ref } = env;
  if (!sourceToken) {
    say('::error::The secret JUICER_SOURCE_TOKEN is not set in this repository (see README.md).');
    return 1;
  }
  let sha;
  try {
    sha = (await gh(['api', `repos/${source}/commits/${encodeURIComponent(branch)}`, '--jq', '.sha'], { token: sourceToken })).trim();
  } catch {
    sha = '';
  }
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    say(`::error::Could not read the branch ${branch} of the Juicer source. Either the secret JUICER_SOURCE_TOKEN is no longer valid, or the branch does not exist (see README.md).`);
    return 1;
  }
  const runs = JSON.parse(await gh(['run', 'list', '--repo', repo, '--workflow', WORKFLOW, '--limit', '300', '--json', 'displayTitle,status,conclusion,url'], { token }));
  const made = decide({ branch, sha, runs });
  if (made.start && env.ONLY_SAY === 'true') {
    say(`${branch} is at ${short(sha)}, which ${made.again ? 'did not pass its automatic build' : 'no automatic run has built yet'}. A build would be started now; this check was asked only to say so.`);
    return 0;
  }
  if (made.start) {
    await gh(['workflow', 'run', WORKFLOW, '--repo', repo, '--ref', ref, '-f', `source_ref=${branch}`, '-f', `builds=${BUILDS}`, '-f', 'publish=false', '-f', `label=${labelOf(branch, sha)}`], { token });
  }
  say(made.text);
  return 0;
}

// Started as a program (not loaded by the tests): the real `gh`, and the run's summary page.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gh = (args, { token }) => new Promise((resolve, reject) => {
    execFile('gh', args, { env: { ...process.env, GH_TOKEN: token }, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => (error ? reject(new Error(`gh ${args[0]}: ${String(stderr).trim() || error.message}`)) : resolve(stdout)));
  });
  const say = (line) => {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY && !line.startsWith('::')) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  try {
    process.exitCode = await main({ env: process.env, gh, say });
  } catch (error) {
    // Only this repository's own requests can end here: what the source answers is never printed.
    say(`::error::The check could not finish. ${error.message}`);
    process.exitCode = 1;
  }
}
