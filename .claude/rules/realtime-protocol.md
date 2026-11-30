# Real-time protocol and reliability

## Message protocol

Never send arbitrary unstructured messages. Every message has `type`, `seq`, `timestamp` and `payload`.

```json
{
  "seq": 1024,
  "type": "PRICE_UPDATE",
  "timestamp": "2026-11-30T10:00:00.000Z",
  "payload": { "symbol": "BTCUSDT", "price": "90001.23" }
}
```

- Contracts are defined as discriminated unions in `packages/shared`.
- Validate incoming messages at the boundary.
- Prices and amounts are decimal strings.

## Connection lifecycle

```text
DISCONNECTED → CONNECTING → CONNECTED → DISCONNECTED → RECONNECTING → RESYNCING → CONNECTED
```

Implement:

- reconnect with exponential backoff + jitter (never a tight loop)
- explicit connection state
- heartbeat ping/pong
- cleanup of timers and listeners
- duplicate event protection
- sequence tracking

## Sequence numbers and recovery

- The server assigns monotonically increasing `seq` per event stream.
- The client detects gaps, e.g. receives 101, 102, 104 → "Expected 103, received 104, GAP DETECTED".
- Recovery: replay missed events from a server buffer when available. Otherwise fall back to a REST snapshot followed by incremental events.
- Duplicate or old `seq` values are ignored (idempotent apply).
- Lesson docs must explain why seq matters in financial apps.

## Debug controls (keep them simple, no complex infra)

`[Disconnect] [Reconnect] [Simulate Network Failure] [Drop Messages] [Delay Messages]`, plus a message-rate selector (1 / 10 / 100 / 500 / 1000 msg/s).
