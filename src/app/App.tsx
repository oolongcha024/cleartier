import { lazy, Suspense } from 'react';
import { HashRouter } from 'react-router';
import { Tooltip } from '@base-ui/react/tooltip';
import { SnackbarProvider } from '../components/ui';
import { ThemeProvider } from '../theme/theme';
import { AppShell } from './AppShell';
import { AppRoutes } from './routes';
import { NetworkLifecycle } from '../features/networks/NetworkLifecycle';
import { DesktopLifecycle } from '../features/desktop/DesktopLifecycle';
import { UpdateLifecycle } from '../features/updates/UpdateLifecycle';

const DevelopmentWorkbench = import.meta.env.DEV
  ? lazy(() => import('../../dev/workbench.tsx'))
  : null;

export default function App() {
  return (
    <ThemeProvider>
      <Tooltip.Provider>
        <SnackbarProvider>
          <HashRouter>
            <NetworkLifecycle />
            <UpdateLifecycle />
            <AppShell>
              <AppRoutes />
            </AppShell>
            <DesktopLifecycle />
            {DevelopmentWorkbench && (
              <Suspense fallback={null}>
                <DevelopmentWorkbench />
              </Suspense>
            )}
          </HashRouter>
        </SnackbarProvider>
      </Tooltip.Provider>
    </ThemeProvider>
  );
}
