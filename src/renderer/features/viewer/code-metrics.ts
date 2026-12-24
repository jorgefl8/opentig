import { useSyncExternalStore } from 'react';
import { DEFAULT_VIRTUAL_FILE_METRICS, type VirtualFileMetrics } from '@pierre/diffs';

let known: { key: string; metrics: VirtualFileMetrics } | null = null;

/** The code's real line height: the styles decide it, by layout and by the interface size on a phone. */
function lineHeight(): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;line-height:var(--diffs-line-height)';
  document.body.append(probe);
  const height = Number.parseFloat(getComputedStyle(probe).lineHeight);
  probe.remove();
  return height > 0 ? height : DEFAULT_VIRTUAL_FILE_METRICS.lineHeight;
}

function snapshot(): VirtualFileMetrics {
  const root = getComputedStyle(document.documentElement);
  const key = root.getPropertyValue('--diffs-line-height') + root.getPropertyValue('--mobile-code-scale');
  if (known?.key !== key) known = { key, metrics: { ...DEFAULT_VIRTUAL_FILE_METRICS, lineHeight: lineHeight() } };
  return known.metrics;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  const style = new MutationObserver(onChange);
  style.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  return () => { window.removeEventListener('resize', onChange); style.disconnect(); };
}

/**
 * What a long file's virtualization multiplies by the lines it hasn't drawn. With another height
 * than the one drawn, the code jumps as those lines come and go. A file takes it when it mounts.
 */
export function useCodeMetrics(): VirtualFileMetrics {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_VIRTUAL_FILE_METRICS);
}
