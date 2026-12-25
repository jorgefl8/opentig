import { createContext, type ReactNode } from 'react';

/** What the viewer shows with nothing open. A context, so a new status redraws only it and not the viewer. */
export const EmptyViewerContext = createContext<ReactNode>(null);
