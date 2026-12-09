# Active task

2026-12-09 — Deploy the reviewed `agent-lab` release candidate `33accdcdf06262367b3cdee1f33c3b4d5ec782b7` to the Intel Mac production stack. The API fix defers optional Milvus client creation until first use, with a regression test proving service construction performs no Milvus connection attempt.

Source commit, tests, clean archive, image digests, staging parity, secret scanning, production baseline and exact resume steps are recorded in `docs/acceptance/DEPLOYMENT_CANDIDATE_2026-12-09.md` and `docs/project/THREAD_HANDOFF.md`.

Status: source commit is pushed and exact-source images passed isolated staging. Production migration and app cutover have **not** run. The target rejects the configured SSH public key, so the production backup status is unverified. Resume only after authorized SSH access works; verify or create a fresh protected backup before migration. Keep the existing production volumes and rollback images.
