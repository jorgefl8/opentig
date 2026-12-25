// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { markViewedFile, readViewedFiles, useViewedFiles, type ViewedFile } from './viewed-files';

const file = (contents: string): ViewedFile => ({ key: ':src/a.ts', contents });

describe('viewed files', () => {
  beforeEach(() => { localStorage.clear(); });

  it('stop counting once the file changes, and count again if it goes back', async () => {
    let view!: ReturnType<typeof useViewedFiles>;
    const Probe = () => { view = useViewedFiles('pull:repo:7'); return null; };
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(Probe)));
    await act(async () => view.setViewed(file('old.first'), true));
    expect([view.isViewed(file('old.first')), view.isViewed(file('old.second'))]).toEqual([true, false]);
    await act(async () => view.setViewed(file('old.first'), false));
    expect(view.isViewed(file('old.first'))).toBe(false);
    await act(async () => root.unmount());
  });

  it('are kept for each document, the ones marked longest ago dropped first', () => {
    for (let index = 0; index < 201; index++) markViewedFile(`commit:${index}`, ':a', '');
    expect(readViewedFiles('commit:0')).toEqual({});
    expect(readViewedFiles('commit:1')).toEqual({ ':a': '' });
    // Unmarking the only file leaves nothing behind.
    markViewedFile('commit:200', ':a', null);
    expect(localStorage.getItem('opentig.viewed-files')).not.toContain('commit:200');
  });

  it('survive storage holding something else', () => {
    localStorage.setItem('opentig.viewed-files', '{"commit:1":3}');
    expect(readViewedFiles('commit:1')).toEqual({});
    expect(markViewedFile('commit:1', ':a', '')).toEqual({ ':a': '' });
  });
});
