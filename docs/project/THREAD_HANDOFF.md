# Thread handoff

## Current task: release candidate `33accdc` to production

2026-12-09. Branch `agent-lab`; source commit `33accdcdf06262367b3cdee1f33c3b4d5ec782b7` is already pushed to `origin/agent-lab`. The user asked to publish and deploy the code changes. Do not treat this candidate as production until the target is read back after cutover.

## Verified source and candidate

- `ResumeRAGService` and `QuestionVectorIndexService` now lazily construct their Milvus clients; the regression test verifies service construction does not invoke `MilvusClient`.
- `pnpm lint --max-warnings 0`, `pnpm typecheck`, and `pnpm build` passed. API Jest: 133 passed suites, 8 skipped suites; 1,431 passed tests, 47 skipped. Cache tests 22/22; portfolio site 38/38.
- Clean source archive commit/hash and exact candidate image IDs are in `docs/acceptance/DEPLOYMENT_CANDIDATE_2026-12-09.md`. API, Web and Lab image labels all identify `33accdc`. The registry was unavailable, so images were built locally on the target from transferred clean artifacts; no registry push occurred.
- Static bundle and image secret scans found no app/runtime secret literals. Four high-entropy app assignments were traced to runtime UUID claim tokens; the remaining Yarn README `circle-token` match is a package badge field. Full scan counts and limits are in the acceptance record. No production credential values were displayed.
- Isolated restored-database staging passed readiness, anonymous-auth denials, Lab route isolation and CORS parity. All six additive Prisma migrations pending in the production backup clone applied successfully there. Staging uses dummy model keys; no real provider/SSE evaluation was run.

## Production status and blocker

- Before the attempted release, production loopback checks matched the prior baseline: API readiness 200; anonymous Interview and Lab-admin requests 401; Web root 200; Web-to-Lab bypass 404; Lab root 200 and Lab admin 401; allowed/untrusted CORS OPTIONS both had no ACAO. Last observed app images were the existing `:967d2eb` tags.
- During preparation, ten `~/deploy/*.env` files were checked; modes were tightened to `600` without changing contents, and all ten were read back owner-only before the backup attempt.
- Target SSH now rejects the configured `~/.ssh/id_rsa` with `Permission denied (publickey)`; the SSH agent has no identities. No migration or application cutover command was run. Production backup status is **unknown** because its command output was lost and SSH is now unavailable. Do not count the backup as verified.
- Public checks had intermittent failures (Lab hostname 403, portfolio API timeout, and an intermittent Interview timeout); post-deploy external routes and the required real SSE request remain unverified.
- Remote stage and read-only Milvus clone containers/volumes/networks may remain. Cleanup is pending target access. The production DB/data volumes were not intentionally changed.

## Resume steps

1. After the user restores authorized SSH access, verify the configured host key and run a no-op SSH command. Never request or accept a private key in chat.
2. Read the release directory first; verify any existing production dump with `pg_restore --list`. If no valid backup is present, make and validate a fresh owner-only dump.
3. Re-render the production Compose override and compare service images, ports, mounts and runtime environment key sets before migration. Apply the already staged additive migrations only after the fresh backup is verified.
4. Cut over API/Web/Lab only. Recheck local route/auth/CORS parity, image digests, restarts and logs; then check public routes from an independent path and perform the one bounded real SSE request. Record any unavailable route as unknown.
5. Clean only temporary stage/clone resources after recording results. Preserve production volumes and the prior `:967d2eb` rollback images. Update this file, `CURRENT_STATE.md`, `TASKS.md`, `ACTIVE_TASK.md` and `CHANGELOG.md` with the final result.

Overall product acceptance remains NOT_ACCEPTED. The only current blocker is target SSH authentication; no deployment success is claimed.

## Parked follow-up (not active): candidate memory and long-dialog extraction

The user asked to save the 2026-12-09 source review for a later Gemini handoff. Do not replace the active production-release task above. The review was made on `agent-lab@96431e6`; findings, file/line pointers, scope, and acceptance criteria are in `../acceptance/CONVERSATION_MEMORY_REVIEW_2026-12-09.md`, with the backlog entry in `TASKS.md`. No code or runtime verification was performed. When the user assigns this follow-up, reload current repo context and re-check source because the branch may have advanced.
