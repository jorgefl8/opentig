import path from 'node:path';
import { Menu, nativeTheme, Tray } from 'electron';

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

  /** `icons` is the folder with the icon for a dark and for a light taskbar. */
  constructor(private readonly icons: string, private readonly name: string, private readonly actions: TrayActions) { this.tooltip = name; }

  /** Windows gives its taskbar a theme of its own, apart from the one of the applications. */
  private icon(): string {
    return path.join(this.icons, nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 'tray-dark.ico' : 'tray-light.ico');
  }

  private readonly followTheme = (): void => { this.tray?.setImage(this.icon()); };

  setVisible(visible: boolean): void {
    if (!visible) {
      nativeTheme.off('updated', this.followTheme);
      this.tray?.destroy();
      this.tray = null;
      return;
    }
    if (this.tray) return;
    this.tray = new Tray(this.icon());
    nativeTheme.on('updated', this.followTheme);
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
