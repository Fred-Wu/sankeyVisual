# Contributing

Run the commands below from the repository root.

## Set up and validate

Use Node.js 24. Install dependencies and the Chromium test browser, then run all checks:

```sh
npm ci
npx playwright install --with-deps --only-shell chromium
npm run check
```

`npm run check` runs linting, type checks, tests, the dependency audit and packaging checks.

## Develop and package

Use `npm start` to start the visual development server. Run `npm run package` to create `dist/sankey-visual-<version>.pbiviz`, including the required [palette licence notices](THIRD_PARTY_NOTICES.md). Use `npm run package` as the certification packaging command: it runs the standard Power BI packager followed by licence inclusion, payload checks and deterministic ZIP finalisation. Local builds, CI artefacts and releases use this same filename. Packaging removes older generated packages for this visual from `dist/`.

## Independent build verification

Run `npm run test:clean-reproducibility` to compare packages from two separate clean installations using the current source and lockfile. The command creates one local source snapshot (including uncommitted review changes), clones it with LF and CRLF checkout settings, runs `npm ci` and `npm run package` in each clone, and compares SHA-256 hashes. Logs and provenance are kept under `.tmp/clean-repro-*/`. It does not modify the working branch or publish anything. Use the approved commit in a clean working tree for submission verification. A result on one operating system does not establish cross-platform reproducibility.

## Submit a change

Keep changes focused and include a regression test for a bug fix. Run `npm run check` before submitting a pull request, and describe the user-facing change and how it was validated.

Every code change, including tests, dependencies and workflows, needs a version increase. Run `npm run version:bump` before committing to update all version fields together (for example, `0.0.1.0` to `0.0.1.1`). Documentation-only changes do not need a bump. CI checks the increase against the pull request base or the previous pushed commit.

While preparing the initial baseline, keep version `0.0.1.0`. The version-increase requirement starts once the `v0.0.1.0` release tag is created.

## Release

The Release workflow runs the full CI checks and publishes a development build when code is pushed to `main`. The GitHub pre-release named **Sankey Visual Development Build** contains `sankey-visual-<version>.pbiviz` and its SHA-256 checksum. Numbered releases use the same filename format.

To publish a numbered GitHub release, push a `v*` tag that matches the package version, for example `v0.0.1.0`. The tagged commit must belong to `main`, and all CI checks must pass. Running **Release** manually from the Actions page rebuilds the development release from `main`. AppSource submission is separate.

Release notes come from [CHANGELOG.md](CHANGELOG.md). Development builds use `Unreleased`, falling back to the latest version section. Numbered releases use the matching version section, falling back to `Unreleased`, and fail if neither contains notes.
