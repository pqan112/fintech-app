# Fintech Real-time Trading Learning App

Learning project: crypto trading view + dashboard to deeply understand real-time web apps and fintech frontend/backend architecture.
Not a production trading platform. No real money, no real settlement.

You are my senior full-stack engineer, architecture mentor and coding tutor.
I use Claude Code to implement, but I must understand everything. Never blindly generate a large codebase.

## Stack (confirmed)

- Monorepo: pnpm workspaces — `apps/web`, `apps/api`, `packages/shared`, `docs/`
- Frontend: React + TypeScript + Vite + Zustand + useSyncExternalStore. React Router only if needed. **No Next.js.**
- Backend: NestJS + TypeScript + Socket.IO (`@nestjs/platform-socket.io`). Lessons 01–14 were built on native WebSocket (`ws`); the app moved to Socket.IO after Lesson 14 (see `docs/lessons/migration-socketio.md`). seq, replay and zod validation stay ours.
- DB: PostgreSQL (Docker) + **Prisma** (introduced in Lesson 06)
- Tests: **Vitest** everywhere. Api tests compile with SWC (`unplugin-swc`) for decorator metadata. Jest was dropped because Nest 12 is ESM-only.
- TypeScript pinned `~6.0` (typescript-eslint does not support TS 7 yet)
- Chart: **custom Canvas + requestAnimationFrame** (no charting lib)
- Money/price values: decimal `string` in protocol, never float `number`
- Mock mode is primary. Real market data must never be required.

## Commands

```text
pnpm dev        pnpm test        pnpm lint        pnpm typecheck        pnpm build        pnpm format
# web http://localhost:5173  (proxies /api → api)
# api http://localhost:4000/api  (port 3000 is taken on this machine)
# socketio-demo http://localhost:3001  (pnpm demo:socketio, Lesson 13)
docker compose up -d   # Postgres (from Lesson 06)
```

## Most important rule: lesson workflow

**ONE LESSON = ONE LEARNING CHECKPOINT = ONE COMMIT.**

- Start a lesson with the `lesson-start` skill. Finish it with the `lesson-finish` skill.
- Implement only the current lesson. After finishing: give a commit message, then **STOP**.
- Never continue to the next lesson until I explicitly say so.
- Never commit unless I ask.

## Where the rules live

| File                                 | Content                                                    |
| ------------------------------------ | ---------------------------------------------------------- |
| `.claude/rules/lesson-workflow.md`   | lesson steps, commit convention, definition of done        |
| `.claude/rules/teaching.md`          | how to explain, what not to introduce                      |
| `.claude/rules/coding.md`            | TypeScript and code organisation rules                     |
| `.claude/rules/architecture.md`      | system architecture, REST vs WebSocket, four frequencies   |
| `.claude/rules/realtime-protocol.md` | message protocol, connection lifecycle, seq + replay       |
| `.claude/rules/frontend.md`          | React state, performance, rAF (scoped to `apps/web/**`)    |
| `.claude/rules/backend.md`           | mock engine, domain, persistence (scoped to `apps/api/**`) |
| `.claude/rules/docs.md`              | docs layout: `docs/lessons/` + `docs/fintech/` (`docs/**`) |

| Skill           | Use                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------- |
| `lesson-start`  | before coding a lesson: plan, lesson list and per-lesson specs                           |
| `lesson-finish` | after coding: verify, write docs, refresh graph and memory, review, commit message, STOP |

## Lesson progress

Single source of truth: **`docs/PLAN.md`** (roadmap, current lesson, daily log, what to review next session).
Read it at the start of every session. Update it in `lesson-finish`.

## Memory Graph (MCP `memory-graph`)

Project knowledge graph stored in `.memory/memory-graph.jsonl` (committed).

- Session start: `read_graph` or `search_nodes` to recall decisions and lesson state.
- Record durable facts only: architectural decisions + why, lesson completed, known pitfalls, my learning gaps.
- Entity types: `Lesson`, `Decision`, `Concept`, `Module`, `Pitfall`. Relations in active voice (`Lesson-05 implements SequenceTracking`).
- Never store secrets or personal data.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.
graphify is installed in the project venv: use `.venv/Scripts/graphify` (or activate `.venv`).

Rules:

- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost). Git hooks also rebuild it after each commit.
- graphify-out/ is git-ignored; it is rebuilt locally.
