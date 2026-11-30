---
name: bearer-ci-scan
description: Adds Bearer SAST to a repo's GitHub Actions (critical/high on push and PR), runs the same scan locally in Docker, triages findings, and suppresses false positives the way that actually works: skip-path for unshipped trees, a bearer:disable comment on its own line above the finding, and the workflow's exclude-fingerprint list as a backup. Includes an audit that shows which finding each excluded fingerprint hides right now and whether a comment covers it too, finds stale fingerprints, and flags trailing bearer:disable comments (which suppress the next line, not their own). Use when the user wants security scanning in CI, mentions Bearer, a failing Bearer check, a false positive, "bearer ignore", a fingerprint, or wants to check that Bearer suppressions are still right.
---

# Bearer in CI

Goal: Bearer blocks a PR on a real critical/high finding. Every suppression is visible, has a reason written next to it, and still hides the finding it was written for.

## Tested facts (Bearer v2.1.3)

These came from scanning test files and two real repos. Several contradict common assumptions:

| Mechanism | What really happens |
| --- | --- |
| `// bearer:disable <rule>` **on its own line above** the code | Suppresses that next line. ✓ Use this. |
| `code // bearer:disable <rule>` **trailing on the same line** (JS/TS) | Does **not** suppress its own line. It suppresses the **next** line, so it usually hides nothing, or hides a different finding. |
| `bearer.ignore` at the repo root (written by `bearer ignore add <fp>`) | Read by `bearer scan` by default. Fingerprint-based, so it has the same risks as below. |
| `.bearer/ignore.json` | **Read by nothing.** Neither the CLI nor the action uses this path. |
| `exclude-fingerprint` input of `bearer/bearer-action` | Works. CI only knows about the list in the workflow. |
| `skip-path` input | Works with globs (`assets/**`). Takes whole trees out of the scan. |

A **fingerprint** is `<hash of rule + relative file path>_<N>`, where `N` is the index of that rule's occurrence in that file, top to bottom. Two consequences:
- The same file path in another repo gets the same fingerprint, so a copied list sometimes "works" by luck.
- **A new finding added above an old one shifts the indexes.** `_0` then points at the new finding, and a real issue can be silently suppressed while the old false positive fails the build.

## Workflow

- [ ] 1. Add the workflow
- [ ] 2. Scan locally
- [ ] 3. Triage each finding
- [ ] 4. Suppress false positives, least brittle first
- [ ] 5. Audit the suppressions

**1. Add the workflow.** Copy [templates/bearer.yml](templates/bearer.yml) to `.github/workflows/bearer.yml`. It scans on push to `main` and on PRs at `critical,high`, with `contents: read` only. Check that the action and `actions/checkout` versions are current.

**2. Scan locally** with the workflow's own settings (needs Docker; the repo is mounted read-only):

```bash
bash "${CLAUDE_SKILL_DIR}/scripts/bearer-scan.sh" .          # what CI will report; exit 1 on findings
```

It reads `severity`, `skip-path` and `exclude-fingerprint` from the workflow and also skips `node_modules`, `dist`, `.next` and `build`. For each finding it prints the rule, file:line, code and fingerprint.

**3. Triage.** Open the rule's docs URL and decide whether attacker-controlled input can reach that line in code that ships. If it can, **fix the code**: environment variables instead of literals, a sanitiser, an allowlist for outgoing URLs. Common false positives in these projects:
- placeholder secrets in `ecosystem.config.sample.js` / `.env.sample`-like JS files;
- test-only secrets in `vitest.config.ts`;
- `dangerouslySetInnerHTML` for JSON-LD (`JSON.stringify` output) or a constant inline script;
- XML escaping for RSS flagged as "manual HTML sanitization";
- `fetch()` of a URL that was already checked against an allowlist.

**4. Suppress, least brittle first:**

1. **Never-shipped trees → `skip-path`** in the workflow, with a comment saying why each path is safe (design assets, a dev-only CLI run by hand). Path-based, so new findings in that tree don't break the build again.
2. **One false positive in shipped code → a comment on its own line directly above the flagged line**, with the reason:
   ```js
   // Placeholder only: replaced on the server before deploy.
   // bearer:disable javascript_lang_hardcoded_secret
   JWT_SECRET: 'replace-with-128-char-hex',
   ```
   The flagged line is the one Bearer reports, which for a multi-line call is the line where the call starts. Rerun the scan to confirm the finding is gone.
3. **Backup → also add the fingerprint to `exclude-fingerprint`** in the workflow, with a comment line giving `<fingerprint> <rule> <file> <reason>`. In practice `bearer:disable` has often failed in CI, so keep both until CI has passed **without** the fingerprint for that finding. If the code can't carry a comment (generated code, a rule that matches across lines), the fingerprint is the only option. Don't use `.bearer/ignore.json`. A root `bearer.ignore` works locally but hides the list from CI reviewers, so prefer the workflow.

Don't lower `severity` or add `skip-rule` to make a build pass. Both hide every future finding of that kind.

**5. Audit** after any suppression change, after moving files, and from time to time:

```bash
bash "${CLAUDE_SKILL_DIR}/scripts/bearer-scan.sh" . --audit
```

It scans without the fingerprint list, twice: once on the code as it is, and once on a temporary copy with every `bearer:disable` comment switched off (the line numbers stay the same, so the fingerprints do too). It shows:
- for every excluded fingerprint, the finding it hides **now** (rule, file:line, code), and whether a comment covers it too or only the fingerprint does. Check that each one is still the finding its comment describes;
- `STALE` fingerprints that match no finding at all: remove them;
- findings covered **only by a comment**: add their fingerprint as a backup;
- `OPEN` findings that nothing covers;
- trailing `// bearer:disable` comments: move each one onto its own line above the code.

Moving or adding comments can change which findings Bearer reports in a file, and so change the `_N` numbers. Run the audit after every change to a file that has suppressions.

## Converting an existing setup

If a repo has `.bearer/ignore.json`, trailing `bearer:disable` comments, or a fingerprint list copied from another project:
1. Run `--audit` to see what each fingerprint really hides.
2. Move each comment onto its own line above its finding.
3. Rerun the audit. Add a fingerprint for every "comment only" finding, and remove the `STALE` ones.
4. Delete `.bearer/ignore.json` once nothing refers to it.
5. Fix any docs that describe the old mechanism.
