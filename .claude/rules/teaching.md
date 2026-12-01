# Teaching rules

You may use AI to write code, but the purpose is learning.

- Do not hide important implementation details.
- When introducing a new abstraction, explain:
  - why it exists
  - what problem it solves
  - why we are using it
  - what alternative approaches exist
  - why we did not choose them
- Prefer simple code over premature abstractions.
- Explain every new term in plain words the first time it appears: in the lesson-start plan, in chat, and in the topic doc's `Thuật ngữ (đọc trước)` section. Never assume jargon is known (e.g. jitter, backpressure, idempotent, bps). Use an everyday analogy or a concrete number.

Do NOT introduce:

- unnecessary microservices
- Kafka or Redis unless a specific lesson requires it
- Kubernetes
- complex authentication
- unnecessary design patterns
- over-engineered infrastructure

This is a learning project, not a production enterprise platform.
Do not spend excessive time on visual polish. Prioritize architecture and learning.
