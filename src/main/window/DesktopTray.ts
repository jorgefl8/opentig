import { Menu, Tray } from 'electron';

export interface TrayActions {
  open(): void;
  openSettings(): void;
  quit(): void;
  connectedBrowsers(): Promise<number>;
}

export function connectedBrowsersLabel(count: number): string {
  return count === 0 ? 'No browsers connected' : `${count} ${count === 1 ? 'browser' : 'browsers'} connected`;
}

/** The icon next to the clock, there while OpenTig keeps running without a window. */
export class DesktopTray {
  private tray: Tray | null = null;
  private tooltip: string;

  constructor(private readonly icon: string, private readonly name: string, private readonly actions: TrayActions) { this.tooltip = name; }

  setVisible(visible: boolean): void {
    if (!visible) { this.tray?.destroy(); this.tray = null; return; }
    if (this.tray) return;
    this.tray = new Tray(this.icon);
    this.tray.setToolTip(this.tooltip);
    this.tray.on('click', () => this.actions.open());
    // Built when it opens, so it says who is connected now.
    this.tray.on('right-click', () => void this.showMenu());
  }

  setTooltip(tooltip: string): void {
    this.tooltip = tooltip;
    this.tray?.setToolTip(tooltip);
  }

  private async showMenu(): Promise<void> {
    const connected = await this.actions.connectedBrowsers().catch(() => null);
    this.tray?.popUpContextMenu(Menu.buildFromTemplate([
      { label: `Open ${this.name}`, click: () => this.actions.open() },
      ...(connected === null ? [] : [{ label: connectedBrowsersLabel(connected), enabled: false }]),
      { type: 'separator' as const },
      { label: 'Settings', click: () => this.actions.openSettings() },
      { label: `Quit ${this.name}`, click: () => this.actions.quit() },
    ]));
  }
}
