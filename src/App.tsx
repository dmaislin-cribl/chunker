import { Divider, RouterProvider, Toast, VerticalNavigation } from '@capra/core';
import { ClockOutlined, Cog, Database, HomeOutlined, Lightbulb, Plus, CircleInfo, QuestionCircleOutlined, Search, Copilot, Table, MonitoringOutlined, CopyOutlined, DiagramSankey, Gauge, Palette, Trophy } from '@capra/icons';
import { Suspense, forwardRef, lazy, useEffect, useRef, useState, type AnchorHTMLAttributes } from 'react';
import { pageKey, pinnedOffset } from './lib/stepFlow';
import { Link as RouterLink, Navigate, Route, Routes, useHref, useLocation, useNavigate, useParams, type NavigateOptions } from 'react-router-dom';
import AssistantDrawer from './components/AssistantDrawer';
import ErrorBoundary from './components/ErrorBoundary';
import SharingPrompt from './components/SharingPrompt';
import StreamActionBanner from './components/StreamActionBanner';
import ProvisioningNotice from './components/ProvisioningNotice';
import { PreviewBanner, PreviewNavItem } from './components/PreviewMode';
import { JobViewerProvider } from './components/JobViewer';
import { TourProvider, useTour } from './components/Tour';
import WelcomePage, { useWelcomeOnStart } from './pages/WelcomePage';
import { AppStateProvider } from './lib/hooks';
import RunsPage from './pages/RunsPage';
import NotFoundPage from './pages/NotFoundPage';

// Pages load on first visit (1.3.75), so the first load stays small (the build warned at 2.7 MB).
const DatasetDetailPage = lazy(() => import('./pages/DatasetDetailPage'));
const CleanupPage = lazy(() => import('./pages/CleanupPage'));
const StreamMapPage = lazy(() => import('./pages/StreamMapPage'));
const ExplorePage = lazy(() => import('./pages/ExplorePage'));
const DocsPage = lazy(() => import('./pages/DocsPage'));
const NewRunPage = lazy(() => import('./pages/NewRunPage'));
const RunDetailPage = lazy(() => import('./pages/RunDetailPage'));
const CompareRunsPage = lazy(() => import('./pages/CompareRunsPage'));
const DatasetSummaryPage = lazy(() => import('./pages/DatasetSummaryPage'));
const AccelerationPage = lazy(() => import('./pages/AccelerationPage'));
const HealthPage = lazy(() => import('./pages/HealthPage'));
const LogsPage = lazy(() => import('./pages/LogsPage'));
const JobsPage = lazy(() => import('./pages/JobsPage'));
const SchedulesPage = lazy(() => import('./pages/SchedulesPage'));
const CopiesPage = lazy(() => import('./pages/CopiesPage'));
const BenchmarksPage = lazy(() => import('./pages/BenchmarksPage'));
const NewBenchmarkPage = lazy(() => import('./pages/NewBenchmarkPage'));
const BenchLibraryPage = lazy(() => import('./pages/BenchLibraryPage'));
const BenchmarkPage = lazy(() => import('./pages/BenchmarkPage'));
const VizPage = lazy(() => import('./pages/VizPage'));
const ArcadePage = lazy(() => import('./pages/ArcadePage'));
const ArcadeHomePage = lazy(() => import('./pages/ArcadeHomePage'));
const TemplatesPage = lazy(() => import('./pages/TemplatesPage'));
const ArchivePage = lazy(() => import('./pages/ArchivePage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

declare module '@capra/core' {
  interface RouterConfig {
    routerOptions: NavigateOptions;
  }
}

/**
 * Navigation items render a plain <a>, which reloads the whole iframe; inside Cribl that load
 * misses the app's files and leaves a blank frame. This routes the click through React Router.
 */
const NavLink = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement> & { href?: string }>(
  ({ href = '/', ...rest }, ref) => <RouterLink ref={ref} to={href} {...rest} />,
);

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:\/\//i;

/** Router hrefs for Capra links. Absolute URLs (links into the Cribl UI, docs) pass through as they
 * are; react-router would otherwise treat them as app paths ("/http:/host/..."). */
function useAppHref(to: string): string {
  const routed = useHref(ABSOLUTE_URL.test(to) ? '.' : to);
  return ABSOLUTE_URL.test(to) ? to : routed;
}

/** Opens the one-minute tour from the navigation. */
function TourNavItem() {
  const { open } = useTour();
  return <VerticalNavigation.Item label="Tour" icon={<Lightbulb />} onClick={open} />;
}

/** The run page, remounted for each run id. */
function RunDetailPageKeyed() {
  const { id = '' } = useParams();
  return <RunDetailPage key={id} />;
}

// 1.3.152: keyed like run pages, so moving from one dataset or benchmark to another never shows the last one's data.
function DatasetDetailPageKeyed() {
  const { id = '' } = useParams();
  return <DatasetDetailPage key={id} />;
}

function BenchmarkPageKeyed() {
  const { id = '' } = useParams();
  return <BenchmarkPage key={id} />;
}

/**
 * 1.3.115: the document scrolls, so a route change kept the old page's scroll position. A new page
 * opens at its top; tabs inside a page (same pageKey: /runs/x and /runs/x/flow) and #hash links don't
 * jump. Also keeps --pinned-top (what is stuck at the top) for scroll-margin-top.
 */
function useScrollManagement(pathname: string, hash: string) {
  const last = useRef(pageKey(pathname));
  useEffect(() => {
    const key = pageKey(pathname);
    if (key !== last.current && !hash) window.scrollTo({ top: 0, behavior: 'auto' });
    last.current = key;
  }, [pathname, hash]);
  useEffect(() => {
    let last = -1;
    const set = () => {
      const v = pinnedOffset();
      if (v !== last) document.documentElement.style.setProperty('--pinned-top', `${(last = v)}px`);
    };
    set();
    const t = window.setInterval(set, 1000);
    window.addEventListener('resize', set);
    return () => { window.clearInterval(t); window.removeEventListener('resize', set); };
  }, [pathname]);
}

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  const [askOpen, setAskOpen] = useState(false);
  useScrollManagement(pathname, location.hash);
  useWelcomeOnStart();
  const page = pathname === '/runs/new' ? 'New run' : pathname.startsWith('/runs/') ? `run ${pathname.split('/')[2]}` : pathname === '/' ? 'Runs' : pathname === '/welcome' ? 'Welcome' : pathname.slice(1).split('/')[0];
  const is = (p: string) => (p === '/' ? pathname === '/' || pathname.startsWith('/runs/') && pathname !== '/runs/new' || pathname.startsWith('/archive') : pathname.startsWith(p));

  return (
    <RouterProvider navigate={navigate} useHref={useAppHref}>
      <Toast.Provider />
      <AppStateProvider>
        <TourProvider>
        <div className="shell">
          <div id="step-live" className="visually-hidden" aria-live="polite" aria-atomic="true" />
          <div className="shell-nav" data-tour="menu">
          <VerticalNavigation aria-label="Chunker navigation">
            {/* 1.3.151: three groups split by dividers (Capra's navigation template), each list named for screen readers. */}
            <VerticalNavigation.ItemList aria-label="Runs">
              <VerticalNavigation.Item as={NavLink} label="Welcome" icon={<CircleInfo />} href="/welcome" isActive={is('/welcome')} />
              <VerticalNavigation.Item as={NavLink} label="Runs" icon={<HomeOutlined />} href="/" isActive={is('/')} />
              <VerticalNavigation.Item as={NavLink} label="New run" icon={<Plus />} href="/runs/new" isActive={pathname === '/runs/new' || is('/templates')} />
              <VerticalNavigation.Item as={NavLink} label="Schedules" icon={<ClockOutlined />} href="/schedules" isActive={is('/schedules')} />
              <VerticalNavigation.Item as={NavLink} label="Continuous Copy" icon={<CopyOutlined />} href="/copies" isActive={is('/copies')} />
              <VerticalNavigation.Item as={NavLink} label="Benchmarks" icon={<Gauge />} href="/benchmarks" isActive={is('/benchmarks')} />
            </VerticalNavigation.ItemList>
            <Divider />
            <VerticalNavigation.ItemList aria-label="Data">
              <VerticalNavigation.Item as={NavLink} label="Datasets" icon={<Table />} href="/explore" isActive={is('/explore')} />
              <VerticalNavigation.Item as={NavLink} label="Jobs and logs" icon={<Search />} href="/jobs" isActive={is('/jobs') || is('/logs')} />
              <VerticalNavigation.Item as={NavLink} label="Stream map" icon={<DiagramSankey />} href="/stream/map" isActive={is('/stream')} />
              <VerticalNavigation.Item as={NavLink} label="Cleanup" icon={<Database />} href="/cleanup/lake" isActive={is('/cleanup')} />
            </VerticalNavigation.ItemList>
            <Divider />
            <VerticalNavigation.ItemList aria-label="Extras">
              <VerticalNavigation.Item as={NavLink} label="Visualizations" icon={<Palette />} href="/viz" isActive={is('/viz')} />
              <VerticalNavigation.Item as={NavLink} label="Arcade" icon={<Trophy />} href="/arcade" isActive={is('/arcade')} />
            </VerticalNavigation.ItemList>
            <VerticalNavigation.Footer>
              <VerticalNavigation.Item label="Ask Chunker" icon={<Copilot />} onClick={() => setAskOpen(true)} />
              <VerticalNavigation.Item as={NavLink} label="Health" icon={<MonitoringOutlined />} href="/health" isActive={is('/health')} />
              <VerticalNavigation.Item as={NavLink} label="Settings" icon={<Cog />} href="/settings" isActive={is('/settings')} />
              <VerticalNavigation.Item as={NavLink} label="Help" icon={<QuestionCircleOutlined />} href="/docs" isActive={is('/docs')} />
              <TourNavItem />
              <PreviewNavItem />
            </VerticalNavigation.Footer>
          </VerticalNavigation>
          </div>
          <main className="main">
            <JobViewerProvider>
            <ErrorBoundary resetKey={pathname}>
            <PreviewBanner />
            <ProvisioningNotice />
            {pathname !== '/welcome' && <StreamActionBanner />}
            <SharingPrompt />
            <Suspense fallback={<div className="page-loading" role="status" aria-label="Loading" />}>
            <Routes>
              <Route path="/" element={<RunsPage />} />
              {/* keyed by location: picking a template or "Run again" while on New run loads its settings */}
              <Route path="/runs/new" element={<NewRunPage key={location.key} />} />
              {/* keyed by run (1.3.108): moving to another run starts the page afresh, not with the last run's state */}
              <Route path="/runs/compare" element={<CompareRunsPage />} />
              <Route path="/runs/:id/play" element={<ArcadePage />} />
              <Route path="/arcade" element={<ArcadeHomePage />} />
              <Route path="/runs/:id/*" element={<RunDetailPageKeyed />} />
              <Route path="/datasets" element={<Navigate to="/cleanup/cache" replace />} />
              <Route path="/cleanup" element={<Navigate to="/cleanup/lake" replace />} />
              {/* 1.3.93: Cleanup's Stream items moved to the Stream map's Inventory. */}
              <Route path="/cleanup/stream" element={<Navigate to="/stream/inventory" replace />} />
              <Route path="/stream" element={<Navigate to="/stream/map" replace />} />
              <Route path="/stream/:tab" element={<StreamMapPage />} />
              <Route path="/cleanup/:tab" element={<CleanupPage />} />
              <Route path="/explore" element={<ExplorePage />} />
              <Route path="/explore/summary" element={<DatasetSummaryPage />} />
              <Route path="/explore/accelerate" element={<AccelerationPage />} />
              <Route path="/explore/:id/*" element={<DatasetDetailPageKeyed />} />
              <Route path="/jobs" element={<JobsPage />} />
              <Route path="/schedules" element={<SchedulesPage />} />
              <Route path="/copies" element={<CopiesPage />} />
              <Route path="/benchmarks" element={<BenchmarksPage />} />
              <Route path="/benchmarks/new" element={<NewBenchmarkPage />} />
              <Route path="/benchmarks/library" element={<BenchLibraryPage />} />
              <Route path="/benchmarks/:id" element={<BenchmarkPageKeyed />} />
              <Route path="/templates" element={<TemplatesPage />} />
              <Route path="/archive" element={<ArchivePage />} />
              <Route path="/viz" element={<VizPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/health" element={<HealthPage />} />
              <Route path="/logs" element={<LogsPage />} />
              <Route path="/welcome" element={<WelcomePage onAsk={() => setAskOpen(true)} />} />
              <Route path="/docs" element={<DocsPage />} />
              <Route path="/help" element={<DocsPage />} />
              <Route path="/runs" element={<Navigate to="/" replace />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
            </Suspense>
            </ErrorBoundary>
            </JobViewerProvider>
          </main>
          <AssistantDrawer isOpen={askOpen} onClose={() => setAskOpen(false)} page={page} />
        </div>
        </TourProvider>
      </AppStateProvider>
    </RouterProvider>
  );
}
