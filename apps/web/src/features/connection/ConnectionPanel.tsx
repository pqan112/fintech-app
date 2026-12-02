import { MarketHeading, MarketTable } from '../market/MarketTable';
import { OrderBookPanel } from '../market/OrderBookPanel';
import { RateSelector } from '../market/RateSelector';
import { OrdersPanel } from '../orders/OrdersPanel';
import { ChartDebugPanel } from './ChartDebugPanel';
import { AbuseControls, BadFrameControls, ConnectionControls } from './ConnectionControls';
import { ConnectionStatus, SessionInfo } from './ConnectionStatus';
import { DebugLog } from './DebugLog';
import { FlushModeSelector } from './FlushModeSelector';
import { FrequencyPanel } from './FrequencyPanel';
import { RecoveryPanel } from './RecoveryPanel';
import { ServerMetricsPanel } from './ServerMetricsPanel';
import { ProfiledSection } from '../perf/ProfiledSection';
import { TradeTape } from '../trades/TradeTape';
import { RenderCounts, RenderTimes } from './RenderCounts';

/**
 * Lesson 07: layout only. It reads no store, so it renders once.
 * Before, it called useConnection() and re-rendered (with all its children) on every frame.
 */
export function ConnectionPanel() {
  return (
    <section className="panel">
      <h2>WebSocket</h2>
      <ConnectionStatus />
      <SessionInfo />
      <ConnectionControls />

      <h3>Sequence &amp; recovery (Lesson 05)</h3>
      <RecoveryPanel />

      <h3>Simulator rate (global, all clients)</h3>
      <RateSelector />

      <h3>Pipeline: four frequencies (Lesson 09)</h3>
      <FlushModeSelector />
      <FrequencyPanel />

      <h3>Chart render loop (Lesson 11: requestAnimationFrame)</h3>
      <ChartDebugPanel />

      <MarketHeading />
      <ProfiledSection id="MarketTable">
        <MarketTable />
      </ProfiledSection>

      <OrderBookPanel />

      <ProfiledSection id="OrdersPanel">
        <OrdersPanel />
      </ProfiledSection>

      <h3>Trade tape (Lesson 10: virtualization + memo)</h3>
      <ProfiledSection id="TradeTape">
        <TradeTape />
      </ProfiledSection>

      <h3>Renders (Lesson 07: who re-renders, how often)</h3>
      <RenderCounts />

      <h3>Render time (Lesson 10: React Profiler, dev only)</h3>
      <RenderTimes />

      <h3>Server (Lesson 14: GET /api/metrics, every 2 s)</h3>
      <ServerMetricsPanel />

      <h3>Debug: send a bad frame</h3>
      <BadFrameControls />
      <AbuseControls />
      <DebugLog />
    </section>
  );
}
