import { useState, type FormEvent } from 'react';
import { useConnectionStore, useHasSocket, useIsOpen } from '../../store/connection-store';
import { useRenderCount } from '../../store/metrics-store';
import { realtime } from '../../realtime/runtime';

/**
 * Buttons. They select booleans (useIsOpen / useHasSocket / frozen), so they re-render when
 * a button must become enabled or disabled, not when the RTT or a price changes.
 */
export function ConnectionControls() {
  useRenderCount('ConnectionControls');
  const isDisconnected = useConnectionStore((s) => s.connection.state === 'DISCONNECTED');
  const frozen = useConnectionStore((s) => s.connection.frozen);
  const open = useIsOpen();
  const hasSocket = useHasSocket();
  const [text, setText] = useState('hello');

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    realtime.sendEcho(text);
  };

  return (
    <>
      <div className="row">
        <button onClick={realtime.connect} disabled={!isDisconnected}>
          Connect
        </button>
        <button onClick={realtime.disconnect} disabled={isDisconnected}>
          Disconnect
        </button>
        <button onClick={realtime.reconnect}>Reconnect</button>
        <form onSubmit={onSubmit} className="row">
          <input value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={!open}>
            Send echo
          </button>
        </form>
      </div>

      <h3>Debug: break the connection</h3>
      <div className="row">
        <button onClick={realtime.simulateNetworkFailure} disabled={!open}>
          Simulate Network Failure
        </button>
        <button onClick={realtime.freeze} disabled={!hasSocket || frozen}>
          Freeze (half-open)
        </button>
        <span className="muted">
          kill the socket (1006) · go silent until the heartbeat notices
        </span>
      </div>
    </>
  );
}

/** Lesson 14: break the server's rules on purpose (watch the Server table and the log). */
export function AbuseControls() {
  useRenderCount('AbuseControls');
  const open = useIsOpen();
  return (
    <div className="row">
      <button onClick={() => realtime.spamCommands(60)} disabled={!open}>
        Spam 60 commands
      </button>
      <button onClick={() => realtime.spamCommands(200)} disabled={!open}>
        Spam 200 commands
      </button>
      <span className="muted">
        burst 40 then RATE_LIMITED · 100 refused in a row → close 1008 → reconnect
      </span>
    </div>
  );
}

export function BadFrameControls() {
  useRenderCount('BadFrameControls');
  const open = useIsOpen();
  return (
    <div className="row">
      <button onClick={() => realtime.sendBadFrame('bad-json')} disabled={!open}>
        Invalid JSON
      </button>
      <button onClick={() => realtime.sendBadFrame('unknown-type')} disabled={!open}>
        Unknown type
      </button>
      <button onClick={() => realtime.sendBadFrame('bad-payload')} disabled={!open}>
        Invalid payload
      </button>
    </div>
  );
}
