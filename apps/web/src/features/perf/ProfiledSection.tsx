import { Profiler, type ProfilerOnRenderCallback, type ReactNode } from 'react';
import { metrics } from '../../store/metrics-store';

/**
 * Lesson 10: React measures how long each commit of this subtree took (actualDuration, ms)
 * and we sum it per second. Dev only: production builds strip the Profiler unless you use
 * React's profiling build.
 *
 * actualDuration = time spent rendering the components that DID render in this commit.
 * memo'd children that were skipped cost (almost) nothing, which is exactly what we want
 * to see.
 */
const onRender: ProfilerOnRenderCallback = (id, _phase, actualDuration) =>
  metrics.countRenderTime(id, actualDuration);

export function ProfiledSection({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Profiler id={id} onRender={onRender}>
      {children}
    </Profiler>
  );
}
