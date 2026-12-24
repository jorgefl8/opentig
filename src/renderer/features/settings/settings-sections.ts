import { IconAdjustmentsHorizontal, IconBrandGithub, IconFolder, IconInfoCircle, IconKeyboard, IconPalette, IconSparkles, IconWorld, type Icon } from '@tabler/icons-react';

/** In the order they're listed. What belongs to the open repository has a page of its own. */
export const SETTINGS_SECTIONS = [
  { id: 'general', label: 'General', group: 'App', icon: IconAdjustmentsHorizontal },
  { id: 'appearance', label: 'Appearance', group: 'App', icon: IconPalette },
  { id: 'shortcuts', label: 'Shortcuts', group: 'App', icon: IconKeyboard },
  { id: 'github', label: 'GitHub accounts', group: 'Connections', icon: IconBrandGithub },
  { id: 'ai', label: 'AI assistance', group: 'Connections', icon: IconSparkles },
  { id: 'webAccess', label: 'Web access', group: 'Connections', icon: IconWorld },
  { id: 'repository', label: 'This repository', group: 'This repository', icon: IconFolder },
  { id: 'about', label: 'About', group: 'OpenTig', icon: IconInfoCircle },
] as const satisfies readonly { id: string; label: string; group: string; icon: Icon }[];

export type SettingsPage = (typeof SETTINGS_SECTIONS)[number]['id'];
/** `home` is the phone's list of pages; a wide window shows General for it. */
export type SettingsSection = SettingsPage | 'home';
