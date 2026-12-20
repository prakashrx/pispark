# Releasing

How a change becomes a version people install: what merging to main does, how a Stable release is cut, and where its notes come from. Installing and updating are in [install](install.md).

## Versions and channels

`package.json` holds the version being built toward, such as `0.7.0`. There are two channels:

| Channel | What it is                  | Version                                              | Published when             |
| ------- | --------------------------- | ---------------------------------------------------- | -------------------------- |
| Latest  | Every change merged to main | `0.7.0-main.52` (the version, then the build number) | A push to main passes CI   |
| Stable  | A release you chose to make | `0.7.0`                                              | The tag `v0.7.0` is pushed |

An install follows one channel ([install](install.md)): Stable sees only Stable releases, Latest sees both and takes the newest.

## Merging to main

`main` is protected: changes arrive only through pull requests, and both Verify checks (Linux and Windows) must pass first. Nobody pushes to it directly, the owner included.

1. The change comes with its notes: lines added to `docs/releases/<version>.md` for the version in `package.json` (see [Release notes](#release-notes)).
2. CI (`.github/workflows/ci.yml`) runs the checks, the tests, the build, the smoke run and the browser suite. A pull request that changes how releases are made or what goes in them (the release workflow or script, package files, the launcher) also rehearses the release: `<version>-pr.<number>` is built for every platform and its archives collected and checked as publishing would, with nothing signed or published.
3. After the merge, `.github/workflows/release.yml` builds the archives for Windows x64, Linux x64 and Linux arm64 while CI runs, and once CI passes on that commit publishes a Latest prerelease, `<version>-main.<run>`, whose text is the notes file. It keeps the newest 10 builds of main and deletes older ones.

Nothing else is needed: a Latest install offers the new build on its About page.

## Cutting a Stable release

1. Read `docs/releases/<version>.md` through: it is what people will be told. Tidy it if several changes left it uneven.
2. Run `node scripts/cut-stable.mjs` (`--dry-run` first shows what it would cut). From the newest commit on main, or `--commit <sha>`, it:
   - checks the commit is on main, passed CI and is not released yet, and that its notes say something is new;
   - pushes the tag `v<version>`, the version in that commit's `package.json`; the Release workflow checks the same again, then builds and publishes the release with the notes file as its text;
   - opens the pull request that raises the version (to the next patch, or `--next <version>`) and starts its notes file;
   - waits for the release and checks it is Stable, complete and built from the commit;
   - merges the version pull request once its checks pass. Until then the workflow refuses to publish builds of main, so that they always sort after the newest Stable release.

Cutting a release publishes: it needs the owner's word like any other publication.

## Release notes

One file per version, `docs/releases/<version>.md`, written in the same change as the code, newest change first. A build of main and the Stable release of the same version share the file, so no build number is needed to find it: `0.7.0-main.52` and `0.7.0` both read `docs/releases/0.7.0.md`.

- **Who they are for:** the person using PiSpark. They say what changes for them, why it is better, and what they need to do, if anything. They are not a record of the code; [AGENTS.md](../AGENTS.md) holds the rule and the style.
- **What gets a note:** anything a person can see, and anything that changes what an agent or an extension can do. Fixes and internal work nobody would notice need none.
- **Where they show:** a release's page on GitHub starts with them, followed by how to install and GitHub's own list of what was merged. In PiSpark, **Settings → About** has "What's new" beside the version, which unfolds the notes of the version that runs, read from the files the release carries (`GET /api/host/notes`), so it works offline. When an update is available, "What's new" in that notice opens the new release's page.
- **No notes, no release:** the workflow stops when `docs/releases/<version>.md` is missing or empty, and a test (`apps/server/test/release-notes.test.ts`) fails before that, when the version in `package.json` has no notes file.
- **Several branches at once:** the files merge by keeping both sides' lines (`merge=union` in `.gitattributes`), so two changes that each add notes do not conflict in a local merge or rebase. If a pull request still shows a conflict in that file, merge main into the branch locally, where it resolves itself. Read the file after such a merge: the order may need a touch.

## What a release holds

Each release has one archive per platform, `pispark-<version>-<os>-<arch>.tar.gz`, and `SHA256SUMS`. An archive holds the pinned Node runtime, the built server, web and launcher with the server's production dependencies, the built-in skills and bundled plugins, the docs (these notes included), and `release.json`, which says what the release is. `scripts/release.mjs` builds it.

To build one locally (Linux releases must be built on Linux, because Windows loses the executable bits):

```sh
npm run build
node scripts/release.mjs --version 0.1.0-main.1 --out release
```
