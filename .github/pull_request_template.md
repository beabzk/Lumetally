## Summary

<!-- What does this change and why? -->

## Testing

- [ ] `pnpm version:check`
- [ ] `pnpm lint`
- [ ] `pnpm format:check`
- [ ] `pnpm test`
- [ ] `pnpm build`
- [ ] `cargo fmt --all -- --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `pnpm test:ui` (when frontend behavior changed)

For native desktop changes, describe any manual checks performed (see `docs/manual-testing.md`).

## Notes for reviewers

- [ ] Accounting, history, projection or export changes have tests proving byte conservation.
- [ ] No real traffic data, hostnames or personal paths are included in code, fixtures or screenshots.
- [ ] Privacy/security model is unchanged (no payload capture, telemetry or unrequested network calls).
