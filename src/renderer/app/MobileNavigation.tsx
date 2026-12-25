import { Component, Suspense, useRef, useState, type ReactNode, type RefObject } from 'react';
import { IconBrandGithub, IconFiles, IconGitCompare, IconHistory, IconSearch, type Icon } from '@tabler/icons-react';
import { lazyWithRetry } from '@/lib/lazy-with-retry';
import { isLowEndDevice, type DeviceHints } from '@/lib/low-end-device';
import { useMobileLayout } from '@/lib/use-mobile-layout';
import { SIDEBAR_VIEWS, type SidebarView } from './navigation/location';

const TABS: Record<SidebarView, { icon: Icon; label: string }> = {
  changes: { icon: IconGitCompare, label: 'Changes' },
  files: { icon: IconFiles, label: 'Files' },
  history: { icon: IconHistory, label: 'History' },
  prs: { icon: IconBrandGithub, label: 'GitHub' },
  search: { icon: IconSearch, label: 'Search' },
};

// Its glass draws what is behind it, so only the phones that show it load it.
const GlassBar = lazyWithRetry(async () => {
  const { default: GlassSurface, GlassLens } = await import('@/components/effects/GlassSurface');
  return { default: function GlassBar({ backdrop, view, onView, children }: { backdrop: RefObject<HTMLElement | null>; view: SidebarView; onView(view: SidebarView): void; children: ReactNode }) {
    return <GlassSurface intro={false} backdrop={backdrop} width="100%" height="100%" borderRadius={999}>
      {children}
      <GlassLens vibrant value={SIDEBAR_VIEWS.indexOf(view)} onChange={(index: number) => onView(SIDEBAR_VIEWS[index]!)}>
        <div className="mobile-navigation-tabs mobile-navigation-lit">
          {SIDEBAR_VIEWS.map((item) => {
            const { icon: TabIcon, label } = TABS[item];
            return <span key={item}><TabIcon /><span>{label}</span></span>;
          })}
        </div>
      </GlassLens>
    </GlassSurface>;
  } };
});

/** A bar that can't load or draw its glass is still a bar. */
class PlainOnError extends Component<{ plain: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? this.props.plain : this.props.children; }
}

/** The phone's tabs, floating over the content. */
export function MobileNavigation({ view, onView, changes, unsavedFiles }: { view: SidebarView; onView(view: SidebarView): void; changes: number; unsavedFiles: boolean }) {
  const mobile = useMobileLayout();
  const [glass] = useState(() => !isLowEndDevice(navigator as DeviceHints) && !window.matchMedia('(prefers-reduced-transparency: reduce)').matches);
  // Sheets and dialogs are outside the app's own element: they cover the bar, and drawing it again under them would slow them down.
  const app = useRef<HTMLElement | null>(null);
  const tabs = <div className="mobile-navigation-tabs">
    {SIDEBAR_VIEWS.map((item) => {
      const { icon: TabIcon, label } = TABS[item];
      return <button key={item} aria-current={view === item ? 'page' : undefined} onClick={() => onView(item)}>
        <TabIcon />
        <span>{label}</span>
        {item === 'changes' && view !== 'changes' && changes > 0 && <span className="mobile-nav-indicator" role="img" aria-label={`${changes} changes`} />}
        {item === 'files' && view !== 'files' && unsavedFiles && <span className="mobile-nav-indicator" role="img" aria-label="Unsaved files" />}
      </button>;
    })}
  </div>;
  const plain = <div className="mobile-navigation-plain">{tabs}</div>;
  return <nav ref={(nav) => { app.current = nav?.parentElement ?? null; }} className="mobile-navigation" aria-label="Repository views">
    {mobile && glass ? <PlainOnError plain={plain}><Suspense fallback={plain}><GlassBar backdrop={app} view={view} onView={onView}>{tabs}</GlassBar></Suspense></PlainOnError> : plain}
  </nav>;
}
