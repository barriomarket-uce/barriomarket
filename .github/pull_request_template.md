## Summary

<!-- What does this PR change and why? -->

## Related requirements

<!-- e.g. REQ-07, REQ-21. State whether each one is in progress or meets the Definition of Done. -->

- REQ-XX

## Verification

<!-- Commands run and their results, environment (Local / QA / PROD), and evidence IDs (EV-Hx-nn) if any. -->

```bash
npx nx affected -t lint test integration-test build --base=origin/qa
```

## Checklist

- [ ] `npx nx affected -t lint test integration-test build` passes
- [ ] `docs/PROGRESS.md` updated (branch, status, evidence and architecture log)
- [ ] Commits follow Conventional Commits
- [ ] No AI attribution in commits, PR description, code, comments or docs
