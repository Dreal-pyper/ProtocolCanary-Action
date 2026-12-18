# Release and compatibility verification records

This document records exactly what was run to verify engine compatibility
with the Action — one row per run, every row with its run URL (the run
evidence for issue #439). It is intentionally literal: a combination that
did not pass is listed as failing or as "not verified", never assumed.

## Engine-compatibility runs

| Date (UTC) | Action commit | Engine | Engine source | Fixtures pack | Scenario | Outcome | Run |
|---|---|---|---|---|---|---|---|
| 2026-10-20 | `ba9a8b5` (branch `feat/436-439-batch`) | 0.2.0 (`v0.2.0`, commit `7e1eb63`) | built from source (`cargo build --release --locked`) | `protocol-28` (commit `75ec2c2`) | `tests/integration/real-engine.test.ts` offline suite (the dedicated engine-compat job) | **PASS** | <https://github.com/nemeregiftbrown-byte/ProtocolCanary-Action/actions/runs/39407695231> |
| 2026-10-20 | `ba9a8b5` (branch `feat/436-439-batch`) | 0.1.1 (`v0.1.1`) | built from source (`cargo build --release --locked`) | `protocol-28` (commit `75ec2c2`) | same suite, legacy engine | **PASS** | <https://github.com/nemeregiftbrown-byte/ProtocolCanary-Action/actions/runs/39407695231> |
| 2026-10-20 | `ba9a8b5` (branch `feat/436-439-batch`) | 0.2.0 (`v0.2.0`) | built from source | tiny generated packs (moved into `tests/integration/real-engine-exit-codes.test.ts`) | the new exit-code/skip suite (issue #438): exits 1, 3, 4, two-invalid-pack, and skipped fixtures | **PASS** (5/5 cases) | <https://github.com/nemeregiftbrown-byte/ProtocolCanary-Action/actions/runs/39407695231> |
| 2026-10-20 | `ba9a8b5` (branch `feat/436-439-batch`) | 0.2.0 (`v0.2.0`) | **installed by the Action itself** (`cargo install --git … --tag v0.2.0`) | `protocol-28` (commit `75ec2c2`) | consumer workflow (`uses: ./`) from this branch, offline | **FAIL** — the Action could not be loaded | <https://github.com/nemeregiftbrown-byte/ProtocolCanary-Action/actions/runs/39407695231> |
| 2026-10-20 | `ba9a8b5` (branch `feat/436-439-batch`) | 0.1.1 (`v0.1.1`) | **installed by the Action itself** (`cargo install --git … --tag v0.1.1`) | `protocol-28` (commit `75ec2c2`) | same consumer scenario | **FAIL** — same load failure | <https://github.com/nemeregiftbrown-byte/ProtocolCanary-Action/actions/runs/39407695231> |
| 2026-12-14 | `f086386` (`main`, scheduled) | 0.3.0 (`v0.3.0`) | built from source (`cargo install --locked --path` at the tag) | `protocol-28` tag and Fixtures `main` | `compat-matrix.yml` offline CLI compatibility cells `v0.3.0 × protocol-28` and `v0.3.0 × main` | **PASS** (both cells classified `supported`) | <https://github.com/StellarCanary/ProtocolCanary-Action/actions/runs/49362089749> |
| 2026-12-15 | `f086386` (`main`, scheduled) | 0.3.0 (`v0.3.0`) | **installed by the Action itself** (`uses: ./`; the binary was restored from the Action's engine cache) | Protocol 30 RPC identity fixture (commit `9feb1a8`) | `weekly-live.yml` live RPC identity, Testnet and Futurenet legs | **PASS** (1/1 applicable checks on each leg) | <https://github.com/StellarCanary/ProtocolCanary-Action/actions/runs/49438459669> |
| — | — | 0.3.0 (`v0.3.0`) | built from source (`cargo build --release --locked`) | `protocol-30` (commit `9feb1a8`) | `tests/integration/real-engine.test.ts` and `real-engine-exit-codes.test.ts` offline suites (`engine-compat.yml`) | **NOT RUN**: `engine-compat.yml` has no run in `StellarCanary/ProtocolCanary-Action` as of 2026-12-18 | — |

An earlier full pass of the same engine-compat job (built from tags,
before the exit-code suite existed) is recorded at
<https://github.com/nemeregiftbrown-byte/ProtocolCanary-Action/actions/runs/39406571511>,
which also contains the first observations of the consumer failure below.

**About the 2026-10-20 links (#837).** Those runs executed in a contributor's
fork (`nemeregiftbrown-byte/ProtocolCanary-Action`, branch
`feat/436-439-batch`), and commit `ba9a8b5` exists only in that fork's
history. Workflow run IDs belong to one repository, so no
`StellarCanary/ProtocolCanary-Action` URL exists for that evidence. The fork
links are kept as the historical record rather than rewritten to canonical
URLs that would not resolve. Every run recorded from 2026-12 onward is a
canonical `StellarCanary/ProtocolCanary-Action` run.

## The consumer failure (historical run; follow-up fix pending verification)

Both consumer runs (the rows above marked FAIL) end at a failure that is
not about engine compatibility at all. The Action fails to load with:

```
##[error]./action.yml (Line: 144, Col: 18): Unrecognized named-value: 'github'.
Located at position 1 within expression: github.token
##[error]Failed to load ./action.yml
```

At the tested commit, the `github-token` input declared
`default: ${{ github.token }}`, but the `github` context is not available
in action-metadata input defaults. That caused every `uses:`-based run to
fail before `cargo install` was reached. The historical 0.1.1 and 0.2.0
consumer outcomes above remain **FAIL** and are not retroactively changed.

The metadata default has since been removed in the v2 preparation changes;
`github-token` is now optional and the Action falls back to `GITHUB_TOKEN`
when the runner provides it, otherwise public API requests are unauthenticated.
The consumer workflows must be rerun against this change before either engine
version is recorded as passing or added to the supported-versions table.

## What was NOT run

- The historical consumer runs did not reach `cargo install --git … --tag
  v0.2.0` (blocked by the load failure above), and no consumer run has passed
  for any engine version as of this record. The engine-compatibility evidence in rows 1–2 comes
  from engines built from source and the Action's own test suite, which is
  exactly what `engine-compat.yml` runs.
- The Fixtures pack tag under test is `protocol-28` (commit `75ec2c2`).
  No other pack tag, protocol, or network scenario was run: the recorded
  scenario is the offline one only.
- The Windows/macOS coverage from issue #436 is process-level (mock
  engine) and does not touch a real engine; it is not recorded here.

## Engine 0.3.0 verification guidance and parameters (#605)

**Status (2026-12-18, #837):** Engine
[`v0.3.0`](https://github.com/StellarCanary/Protocol-Canary/releases/tag/v0.3.0)
was published on 2026-11-03. Scenario 2 (the pinned Protocol 30 Fixtures
commit) and both networks in scenario 3 have a recorded **PASS** in the
weekly live run above. That run selected each network's passphrase through
the Action's `network` input and did not pass an explicit
`network-passphrase`. Scenario 1, the offline suites built from source, has
**not been run**, so `0.3.0` is not certified under these criteria.

### Required Test Scenarios
To certify engine 0.3.0 compatibility and record an official **PASS** outcome, execution must cover:
1. **Offline Test Suite:** Run `tests/integration/real-engine.test.ts` and `tests/integration/real-engine-exit-codes.test.ts` against the engine built from source (`cargo build --release --locked`).
2. **Fixture Pack Commit:** Verification must pin immutable 40-character commit SHAs in `ProtocolCanary-Fixtures` (specifically commit `9feb1a85f64cd43201685fe233bf9ef15a38a752` for Protocol 30).
3. **CLI Options and Passphrase:** Explicit `--network-passphrase` parameter support must be tested across both Testnet (`Test SDF Network ; September 2015`) and Futurenet (`Test SDF Future Network ; October 2022`).
4. **Recording Outcomes:** Each test scenario must record the exact GitHub Actions run URL, target commit, engine source, and scenario parameters in the compatibility table above. Assumed or estimated passes are strictly prohibited.

