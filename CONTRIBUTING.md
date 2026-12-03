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

Use `npm start` to start the visual development server. Run `npm run package` to create the `.pbiviz` in `dist/`, including the required [palette licence notices](THIRD_PARTY_NOTICES.md).

## Submit a change

Keep changes focused and include a regression test for a bug fix. Run `npm run check` before submitting a pull request, and describe the user-facing change and how it was validated.
