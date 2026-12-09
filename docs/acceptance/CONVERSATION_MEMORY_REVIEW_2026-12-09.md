# Conversation memory and long-dialog review

Date: 2026-12-09
Reviewed checkout: `agent-lab` at `96431e6` (release-candidate source `33accdc` included)
Review type: source-only; no tests, live services, provider calls, or deployment were run.

## Findings from current source

1. **Long-term recall timestamp contract is inconsistent.** `MemoryService.buildContext` filters on top-level `Memory.timestamp` and treats a missing value as epoch zero (`apps/api/src/modules/memory/memory.service.ts:248-263`). Current Qdrant and Milvus adapters return `createdAt` only inside `metadata`; the Mem0 adapter maps `metadata` but does not populate top-level `timestamp`. Consequently, memories returned by these adapters are filtered as expired before `longTermContext` is built. This is a source-level data-shape conclusion and has not been reproduced against live stores.
2. **The default interview route does not consume the long-context summary.** `ContextManager` summarizes only at the top watermark; the caller supplies an empty previous summary, does not persist the result, and the summarizer truncates input to the first 8,000 characters (`apps/api/src/modules/agent/services/context-manager.service.ts:20-61`; `apps/api/src/modules/agent/interview-agent.service.ts:252-303`). The default engine is `multi`; that branch sends `userInput` and `interviewContext` to `MultiAgentService.stream`, not the compacted `finalMessages` (`interview-agent.service.ts:305-402`). Redis summary accessors exist, but source search found no conversation-flow caller.
3. **There are separate state boards, not one shared candidate-memory contract.** Candidate `WorkingState` is a small Redis hash (`redis-memory.store.ts:6-13`). LangGraph has per-thread PostgreSQL checkpoints and shared graph state (`agents/multi-agent/state.ts`; `modules/agent/multi-agent.service.ts:90-99`). Agent Team stores JSON `state`, `history`, and `checkpointSeq` in `AgentTeamSession`, then injects its current state and the latest six history entries into each role prompt (`schema.prisma:1870-1898`; `agent-lab/agent-team-runtime.service.ts:623-656`). Agent Team is a distinct Agent Lab runtime, not the candidate interview's board.
4. **Working-state fields do not yet form an evidence-backed skill profile.** The interview turn writer appends the question-bank `bank` value to `coveredSkills` and updates question fields (`interview-agent.service.ts:487-495`). The lifecycle end path reads `scoreHistory`, but source search found no domain write path for it. The end-of-interview `candidateProfile` is serialized and passed to `MemoryService.memorize`, rather than persisted by this path as a normalized profile record (`interview-lifecycle.controller.ts:613-634`).
5. **Per-turn long-term writes are raw and overlapping.** Each turn memorizes recent messages plus the current user/assistant pair (`interview-agent.service.ts:498-505`). Qdrant creates a random UUID point for each write and stores the concatenated text (`qdrant-memory.store.ts:72-100`), so idempotency/deduplication is not provided by this path. `invalidateMemory` and expiry cleanup only clear process-local metadata (`memory.service.ts:107-124, 276-280`).

## Recommended follow-up scope

Keep the current modular monolith and stores. Define explicit contracts for: (a) the transcript as source evidence, (b) a typed per-session working board, (c) a durable rolling summary/checkpoint, and (d) semantic candidate facts and skill evidence with source message/answer IDs, organization/user scope, timestamps, and confidence. Route the same curated summary and evidence into the default LangGraph path and Agent Team only where their product contracts require it. Keep raw transcript recoverable; make extracted state derived and rebuildable. Add idempotent writes and real retention/deletion across configured stores. Do not treat a generated summary as an assessment result.

## Acceptance criteria for implementation

- Fresh and expired records are correctly retained/filtered for each enabled memory adapter; the normalized time field is covered by regression tests.
- A long synthetic conversation preserves earlier confirmed facts and later corrections through multiple summary checkpoints; the summary is persisted, bounded, and consumed by the default `multi` route.
- Skill/profile fields come from saved answer/evaluation evidence with provenance; question-bank category values are not written as candidate skills, and score history has a verified writer.
- Duplicate turn retries do not create duplicate semantic memories; organization/user isolation, deletion, and retention are verified against the actual configured stores.
- Update `docs/agent/MEMORY.md` and project architecture/context documents to match the implemented data flow. Record tests and runtime checks separately; do not claim live Mem0 or model behavior without evidence.

This is a parked task for a later user-directed Gemini handoff. It is not the current release task.
