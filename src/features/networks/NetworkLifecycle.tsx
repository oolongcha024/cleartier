import { useEffect } from 'react';
import { telemetry, useNetworkStore } from './store';
import { watchWindowVisibility } from '../../platform/window-visibility';
import { useWindowProtection } from '../desktop/window-state';

// Mounted once by the application. Layout and route lifetimes own no sampling.
export function NetworkLifecycle() {
  const initialize = useNetworkStore((state) => state.initialize);
  const refresh = useNetworkStore((state) => state.refreshRuntime);
  const writing = useNetworkStore((state) => state.writing);
  useWindowProtection(writing);
  useEffect(() => {
    void initialize();
    const stopVisibility = watchWindowVisibility((visible) => {
      telemetry.setVisible(visible);
      if (visible) void refresh();
    });
    const timer = setInterval(() => {
      telemetry.expire();
      void refresh();
    }, 1000);
    const focused = () => {
      void refresh();
    };
    window.addEventListener('focus', focused);
    return () => {
      clearInterval(timer);
      stopVisibility();
      window.removeEventListener('focus', focused);
    };
  }, [initialize, refresh]);
  return null;
}
