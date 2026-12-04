---
paths:
  - 'docs/**'
---

# Documentation

Docs live in two folders. Lesson numbers (01–15, code order) and topic numbers (01–12) are different sequences, so they are kept apart.

| Folder          | One file per | Numbered by    | Content                                                            |
| --------------- | ------------ | -------------- | ------------------------------------------------------------------ |
| `docs/lessons/` | lesson       | lesson (01–15) | short checkpoint: goal, what was built, decisions, tests           |
| `docs/fintech/` | topic        | topic (01–12)  | the knowledge, full template below; several lessons extend one doc |

`docs/PLAN.md` tracks progress (roadmap, log, review list). It uses neither template.

## docs/fintech/ (topic docs)

```text
01-websocket-basics  02-message-protocol  03-reconnection  04-sequence-and-replay
05-rest-websocket-sync  06-dynamic-ui  07-websocket-performance  08-react-external-store
09-request-animation-frame  10-cursor-pagination  11-production-considerations
12-testing-realtime
```

Each topic doc uses this template:

```md
# <Topic>

## Thuật ngữ (đọc trước)

## What I learned

## Why this matters in Fintech

## Core concept

## Architecture

## Implementation

## Important code

## Common mistakes

## Performance considerations

## Interview questions

## Things I should remember

## Exercises
```

- `Thuật ngữ (đọc trước)`: every jargon term the doc uses (networking, TypeScript, Nest/React, trading, maths), each explained in 1–2 plain Vietnamese sentences, with an everyday analogy or a concrete example where it helps. Assume the reader does not know the term yet. A term already explained in an earlier topic doc gets a link to that doc, not a repeat. When one word has two meanings (e.g. price tick vs timer tick), say so explicitly.
- When a lesson extends an existing topic doc, mark which lesson added which part.
- Questions the user asks during a lesson are answered in the relevant topic doc, as `### Q: ... (câu hỏi của bạn trong buổi học)`. Only questions about the lesson's knowledge (concepts, code, trade-offs). Questions about the repo, tooling, docs layout or workflow do not go in docs.

## docs/lessons/ (lesson docs)

File name: `lesson-NN-<slug>.md` (e.g. `lesson-03-mock-market-engine.md`). Keep it short:

```md
# Lesson NN — <title>

- **Commit:** <hash or "(chờ commit)">
- **Kiến thức:** links to the docs/fintech/ sections this lesson wrote

## Mục tiêu

## Đã làm

## Quyết định

## Pitfall (if any)

## Test

## Quan sát (how to see it in the running app)

## Câu hỏi trong buổi (one line each, link to the fintech answer)
```

## Both

- Explain the actual implementation in this repo (real file paths and snippets), not generic textbook content.
- Link between them with relative paths (`../fintech/...`, `../lessons/...`).
