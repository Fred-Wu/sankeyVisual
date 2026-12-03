# Repository rules

- Every code change must include a version increase. Run `npm run version:bump` once for each change being committed, including changes to tests, dependencies, build scripts or workflows. Documentation-only changes do not need a bump.
- Keep all version fields in `package.json`, `package-lock.json` and `pbiviz.json` synchronised. Routine bumps increment the fourth component (for example, `0.0.1.0` to `0.0.1.1`).
- Run `npm run check` before completing code changes. Release only from `main`.
- Use Australian English in documentation and user-facing text.
