// Cuts a Stable release from a commit on main that passed CI, then raises the version for builds of main:
//
//   node scripts/cut-stable.mjs [--commit <sha>] [--next <version>] [--dry-run]
//
// 1. Checks the commit (default: the newest on main) is on main, passed CI, and is not released yet.
// 2. Tags it v<version>, the version in its package.json; the Release workflow publishes Stable from the tag.
// 3. Opens the pull request that raises the version to <next> (default: the next patch) with its notes file.
// 4. Waits for the release and checks it is Stable, complete and built from the commit.
// 5. Merges the version pull request once its checks pass, so builds of main publish again.
//
// Needs git and gh, signed in with the right to push tags and merge. Publishing needs the owner's word (docs/releasing.md).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = args.includes("--dry-run");

const run = (command, ...rest) => execFileSync(command, rest, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const git = (...rest) => run("git", ...rest);
const gh = (...rest) => run("gh", ...rest);
const json = (...rest) => JSON.parse(gh(...rest));
const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
/** Asks until `ready` gives a value: GitHub takes a moment to list a new run or check. */
const until = async (what, ready, seconds = 600) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(10)) {
    const value = ready();
    if (value) return value;
  }
  fail(`Gave up waiting for ${what}.`);
};

const repo = json("repo", "view", "--json", "nameWithOwner").nameWithOwner;
git("fetch", "--quiet", "origin", "main", "--tags");
const commit = git("rev-parse", `${option("commit") ?? "origin/main"}^{commit}`);
const version = JSON.parse(git("show", `${commit}:package.json`)).version;
const tag = `v${version}`;
const next = option("next") ?? version.replace(/\d+$/, (patch) => String(Number(patch) + 1));

// What is cut: on main, passed CI, not released, with notes.
if (spawnSync("git", ["merge-base", "--is-ancestor", commit, "origin/main"]).status !== 0) fail(`${commit} is not on main.`);
const [ci] = json(
  "run",
  "list",
  "--workflow",
  "ci.yml",
  "--commit",
  commit,
  "--event",
  "push",
  "--limit",
  "1",
  "--json",
  "status,conclusion,url",
);
if (ci?.conclusion !== "success")
  fail(`CI has not passed on ${commit.slice(0, 7)}${ci ? ` (${ci.status} ${ci.conclusion}: ${ci.url})` : ""}.`);
if (git("ls-remote", "--tags", "origin", tag)) fail(`${tag} is already tagged.`);
if (!/^\d+\.\d+\.\d+$/.test(next) || next === version) fail(`--next must be a new version x.y.z, not ${next}.`);
const notes = git("show", `${commit}:docs/releases/${version}.md`);
if (notes.includes("Nothing new yet.")) fail(`docs/releases/${version}.md says nothing is new: nothing to release.`);

console.log(`Stable ${tag} from ${commit.slice(0, 7)}, then builds of main as ${next}.\n\n${notes}\n`);
if (dryRun) process.exit(0);

// The tag: the Release workflow checks the same and publishes.
git("tag", "-a", tag, commit, "-m", `PiSpark ${version}`);
git("push", "--quiet", "origin", tag);
console.log(`Pushed ${tag}.`);

// The version for builds of main, in a pull request so CI checks it like any change.
const branch = `version-${next}`;
const folder = mkdtempSync(join(tmpdir(), "pispark-version-"));
try {
  git("worktree", "add", "--quiet", "-b", branch, folder, "origin/main");
  const edit = (file, change) => {
    const path = join(folder, file);
    const data = JSON.parse(readFileSync(path, "utf8"));
    change(data);
    writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  };
  edit("package.json", (data) => (data.version = next));
  edit("package-lock.json", (data) => (data.version = data.packages[""].version = next));
  writeFileSync(
    join(folder, `docs/releases/${next}.md`),
    `# PiSpark ${next}\n\nNothing new yet. What changes after ${version} is added here as it is merged.\n`,
  );
  git("-C", folder, "add", "-A");
  git("-C", folder, "commit", "--quiet", "-m", `Version ${next} for builds of main after ${tag}`);
  git("-C", folder, "push", "--quiet", "-u", "origin", branch);
} finally {
  git("worktree", "remove", "--force", folder);
  rmSync(folder, { recursive: true, force: true });
}
const title = `Version ${next} for builds of main after ${tag}`;
const pr = gh(
  "pr",
  "create",
  "--repo",
  repo,
  "--head",
  branch,
  "--title",
  title,
  "--body",
  `Raises the version after Stable ${tag}, so builds of main publish again as ${next}-main.<n>.`,
);
console.log(`Opened ${pr}.`);

// The release: Stable, every archive, built from the commit.
const release = await until(
  `the Release run for ${tag}`,
  () => json("run", "list", "--workflow", "release.yml", "--branch", tag, "--limit", "1", "--json", "databaseId")[0],
);
console.log(`Release run: https://github.com/${repo}/actions/runs/${release.databaseId}`);
gh("run", "watch", String(release.databaseId), "--exit-status", "--interval", "20");
const published = json("release", "view", tag, "--repo", repo, "--json", "isPrerelease,assets,url");
const tagged = git("ls-remote", "origin", `refs/tags/${tag}^{}`).split(/\s/)[0];
if (published.isPrerelease || published.assets.length !== 4 || tagged !== commit) fail(`${tag} is not as cut: ${published.url}`);
console.log(`Published ${published.url}`);

// The version pull request: merged once its checks pass. Its required checks start a little after
// the others, and gh refuses to watch them until one has reported.
const requiredReported = () =>
  Number(spawnSync("gh", ["pr", "checks", pr, "--required", "--json", "name", "--jq", "length"], { encoding: "utf8" }).stdout) > 0;
await until(`the required checks on ${pr}`, requiredReported);
gh("pr", "checks", pr, "--watch", "--required", "--interval", "20");
gh("pr", "merge", pr, "--squash", "--delete-branch");
console.log(`Merged ${pr}: builds of main are ${next}-main.<n>.`);
