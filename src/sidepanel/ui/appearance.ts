import type { Language } from '../../types';
import { CopyKey, formatNum, UI_COPY } from '../copy';

export type PanelThemeMode = 'dark' | 'light' | 'system';
export type PanelDensity = 'comfortable' | 'compact';

export interface PanelAppearance {
  mode: PanelThemeMode;
  accentHue: number;
  density: PanelDensity;
}

const STORAGE_KEY = 'panelAppearance';

const DEFAULT_APPEARANCE: PanelAppearance = {
  mode: 'dark',
  accentHue: 238,
  density: 'comfortable',
};

const ACCENT_PRESET_HUES = [238, 210, 162, 276, 336, 24] as const;

function sanitizeAppearance(raw: unknown): PanelAppearance {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_APPEARANCE };
  const r = raw as Record<string, unknown>;
  const mode: PanelThemeMode =
    r.mode === 'light' || r.mode === 'system' || r.mode === 'dark' ? r.mode : 'dark';
  const hueNum = Number(r.accentHue);
  const accentHue = Number.isFinite(hueNum) ? Math.max(0, Math.min(360, Math.round(hueNum))) : 238;
  const density: PanelDensity = r.density === 'compact' ? 'compact' : 'comfortable';
  return { mode, accentHue, density };
}

export class PanelAppearanceController {
  private state: PanelAppearance = { ...DEFAULT_APPEARANCE };
  private mql: MediaQueryList = window.matchMedia('(prefers-color-scheme: light)');
  private getLang: () => Language;
  private popover: HTMLElement | null = null;
  private triggerBtn: HTMLButtonElement | null = null;

  constructor(getLang: () => Language) {
    this.getLang = getLang;
  }

  public async init(triggerBtn: HTMLButtonElement | null, popoverEl: HTMLElement | null): Promise<void> {
    this.triggerBtn = triggerBtn;
    this.popover = popoverEl;

    try {
      const stored = await chrome.storage.local.get(STORAGE_KEY);
      this.state = sanitizeAppearance(stored[STORAGE_KEY]);
    } catch {
      this.state = { ...DEFAULT_APPEARANCE };
    }

    this.applyToDocument();
    this.buildPopover();

    this.mql.addEventListener('change', () => {
      if (this.state.mode === 'system') this.applyToDocument();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[STORAGE_KEY]) {
        this.state = sanitizeAppearance(changes[STORAGE_KEY].newValue);
        this.applyToDocument();
        this.syncPopoverControls();
      }
    });

    if (this.triggerBtn && this.popover) {
      this.triggerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePopover();
      });

      document.addEventListener('click', (e) => {
        if (!this.popover || this.popover.hidden) return;
        const t = e.target as Node | null;
        if (t && !this.popover.contains(t) && t !== this.triggerBtn && !this.triggerBtn?.contains(t)) {
          this.closePopover();
        }
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.popover && !this.popover.hidden) {
          this.closePopover();
          this.triggerBtn?.focus();
        }
      });
    }
  }

  public get(): PanelAppearance {
    return { ...this.state };
  }

  public async setPatch(patch: Partial<PanelAppearance>): Promise<void> {
    this.state = sanitizeAppearance({ ...this.state, ...patch });
    this.applyToDocument();
    this.syncPopoverControls();
    await chrome.storage.local.set({ [STORAGE_KEY]: this.state }).catch(() => {});
  }

  public applyLocale(): void {
    this.buildPopover();
  }

  public closePopover(): void {
    if (!this.popover) return;
    this.popover.hidden = true;
    this.triggerBtn?.setAttribute('aria-expanded', 'false');
  }

  private togglePopover(): void {
    if (!this.popover) return;
    const willOpen = this.popover.hidden;
    this.popover.hidden = !willOpen;
    this.triggerBtn?.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) this.syncPopoverControls();
  }

  private applyToDocument(): void {
    const resolvedTheme =
      this.state.mode === 'system' ? (this.mql.matches ? 'light' : 'dark') : this.state.mode;
    document.documentElement.dataset.panelTheme = resolvedTheme;
    document.documentElement.dataset.density = this.state.density;
    document.documentElement.style.setProperty('--accent-hue', String(this.state.accentHue));
  }

  private buildPopover(): void {
    if (!this.popover) return;
    const lang = this.getLang();
    const c = (k: CopyKey): string => UI_COPY[lang][k];

    const title = document.createElement('div');
    title.className = 'pop-title';
    title.textContent = c('panelAppTitle');

    // Mode segmented
    const modeLabel = document.createElement('span');
    modeLabel.className = 'field-label';
    modeLabel.textContent = c('panelModeLabel');

    const modeSeg = document.createElement('div');
    modeSeg.className = 'seg';
    modeSeg.setAttribute('role', 'radiogroup');
    const modes: Array<[PanelThemeMode, CopyKey]> = [
      ['dark', 'panelModeDark'],
      ['light', 'panelModeLight'],
      ['system', 'panelModeSystem'],
    ];
    for (const [m, key] of modes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-opt';
      b.dataset.appMode = m;
      b.setAttribute('role', 'radio');
      b.textContent = c(key);
      b.addEventListener('click', () => void this.setPatch({ mode: m }));
      modeSeg.appendChild(b);
    }

    // Accent hue presets + fine slider
    const accentHead = document.createElement('div');
    accentHead.className = 'range-head';
    const accentLabel = document.createElement('span');
    accentLabel.className = 'field-label';
    accentLabel.textContent = c('panelAccentLabel');
    const accentVal = document.createElement('span');
    accentVal.className = 'row-sub';
    accentVal.id = 'panel-hue-val';
    accentHead.append(accentLabel, accentVal);

    const dotsRow = document.createElement('div');
    dotsRow.className = 'hue-dots';
    for (const hue of ACCENT_PRESET_HUES) {
      const dotBtn = document.createElement('button');
      dotBtn.type = 'button';
      dotBtn.className = 'hue-dot-btn';
      dotBtn.dataset.hue = String(hue);
      dotBtn.style.background = `hsl(${hue} 78% 54%)`;
      dotBtn.setAttribute('aria-label', `${c('panelAccentLabel')} ${formatNum(hue, lang)}°`);
      dotBtn.addEventListener('click', () => void this.setPatch({ accentHue: hue }));
      dotsRow.appendChild(dotBtn);
    }

    const hueSlider = document.createElement('input');
    hueSlider.type = 'range';
    hueSlider.className = 'range-input';
    hueSlider.id = 'panel-hue-slider';
    hueSlider.min = '0';
    hueSlider.max = '360';
    hueSlider.step = '2';
    hueSlider.setAttribute('aria-label', c('panelAccentLabel'));
    hueSlider.addEventListener('input', () => {
      const hue = Number(hueSlider.value) || 238;
      document.documentElement.style.setProperty('--accent-hue', String(hue));
      accentVal.textContent = `${formatNum(hue, this.getLang())}°`;
    });
    hueSlider.addEventListener('change', () => {
      void this.setPatch({ accentHue: Number(hueSlider.value) || 238 });
    });

    // Density segmented
    const densityLabel = document.createElement('span');
    densityLabel.className = 'field-label';
    densityLabel.textContent = c('panelDensityLabel');

    const densitySeg = document.createElement('div');
    densitySeg.className = 'seg';
    densitySeg.setAttribute('role', 'radiogroup');
    const densities: Array<[PanelDensity, CopyKey]> = [
      ['comfortable', 'panelDensityComfort'],
      ['compact', 'panelDensityCompact'],
    ];
    for (const [d, key] of densities) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-opt';
      b.dataset.appDensity = d;
      b.setAttribute('role', 'radio');
      b.textContent = c(key);
      b.addEventListener('click', () => void this.setPatch({ density: d }));
      densitySeg.appendChild(b);
    }

    this.popover.replaceChildren(
      title,
      modeLabel,
      modeSeg,
      accentHead,
      dotsRow,
      hueSlider,
      densityLabel,
      densitySeg
    );
    this.syncPopoverControls();
  }

  private syncPopoverControls(): void {
    if (!this.popover) return;
    const lang = this.getLang();
    this.popover.querySelectorAll<HTMLButtonElement>('[data-app-mode]').forEach((b) => {
      const on = b.dataset.appMode === this.state.mode;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    this.popover.querySelectorAll<HTMLButtonElement>('[data-app-density]').forEach((b) => {
      const on = b.dataset.appDensity === this.state.density;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    this.popover.querySelectorAll<HTMLButtonElement>('[data-hue]').forEach((b) => {
      b.classList.toggle('selected', Number(b.dataset.hue) === this.state.accentHue);
    });
    const slider = this.popover.querySelector<HTMLInputElement>('#panel-hue-slider');
    if (slider) slider.value = String(this.state.accentHue);
    const val = this.popover.querySelector<HTMLElement>('#panel-hue-val');
    if (val) val.textContent = `${formatNum(this.state.accentHue, lang)}°`;
  }
}
