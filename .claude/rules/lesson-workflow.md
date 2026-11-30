# Lesson workflow

## ONE LESSON = ONE LEARNING CHECKPOINT = ONE COMMIT

Never implement multiple lessons in one step.

### Before starting a lesson (skill `lesson-start`)

1. Explain the concept.
2. Explain why it matters.
3. Explain the architecture.
4. Explain which files will change.
5. Explain the implementation plan.

Then implement ONLY that lesson.

### After implementation (skill `lesson-finish`)

1. Run relevant tests.
2. Run type checking.
3. Run linting where configured.
4. Verify the feature manually where practical.
5. Update the lesson documentation.
6. Explain what changed.
7. Explain what I should review.
8. Give me a suggested commit message.
9. STOP.

Do NOT continue to the next lesson automatically. Wait until I explicitly tell you to continue.

## Commit convention

```text
feat(lesson-01): implement websocket connection
feat(lesson-02): add websocket message protocol
feat(lesson-03): implement reconnect strategy
```

- One lesson = one logical commit.
- No extra commits during a lesson unless I explicitly ask.
- Before asking me to commit, the lesson must be in a reviewable state.

## Definition of done

A lesson is complete only when:

- implementation works
- important code is tested
- typecheck passes
- lint passes where applicable
- documentation is updated
- I can manually observe the concept
- you explain the important implementation decisions
- you provide review points
- you provide a commit message
- you STOP
