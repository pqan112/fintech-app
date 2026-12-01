---
name: lesson-finish
description: Finish a lesson of the fintech real-time learning project. Use after a lesson's implementation is done. Verifies, updates docs, refreshes graphify and memory graph, explains, gives a commit message, then STOPS.
---

# lesson-finish

Run the steps in order. Report each result faithfully. If anything fails, fix it or report it; never hide it.

1. `pnpm test`: relevant tests pass.
2. `pnpm typecheck`: passes.
3. `pnpm lint`: passes.
4. Manual verification: run the app (`pnpm dev`) where practical and describe what the user should observe (for example, state transitions in the debug panel).
5. Docs (format in `.claude/rules/docs.md`):
   - write `docs/lessons/lesson-NN-<slug>.md` for this lesson;
   - create or extend the topic doc(s) under `docs/fintech/` mapped in the `lesson-start` table;
   - use real paths and snippets from this repo.
6. Refresh the code graph: `.venv/Scripts/graphify update .`
7. Memory graph (MCP `memory-graph`): add or update entities for this Lesson, the key Decisions (with why) and any Pitfalls found. Link them with relations.
8. Update `docs/PLAN.md`:
   - roadmap row: status + doc link (the commit hash is filled in at the next session)
   - "Trạng thái hiện tại": current/next lesson
   - "Nhật ký": a dated entry with: đã làm, quyết định quan trọng, câu hỏi của user trong buổi học, chưa làm / để sau
   - "Ôn lại nhanh trước buổi sau": 2–3 concrete review items
   - Questions the user asked during the lesson must also be answered in the topic doc (`docs/fintech/`) and listed in the lesson doc (`docs/lessons/`).
9. Report to the user:
   - What changed (files, grouped)
   - Important implementation decisions + rejected alternatives
   - What to review (specific `file:line` pointers)
   - Suggested commit message: `feat(lesson-NN): <summary>`
10. **STOP.** Do not commit unless asked. Do not start the next lesson.
