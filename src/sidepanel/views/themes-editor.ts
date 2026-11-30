import { SettingsManager } from '../../core/settings';
import {
  BUILT_IN_IG_THEMES,
  cloneTheme,
  exportThemesBundleJson,
  IgTheme,
  IgThemeColors,
  LIVE_THEME_DRAFT_KEY,
  parseImportedThemesJson,
  readUserThemes,
  resolveThemeById,
  USER_THEMES_STORAGE_KEY,
  writeUserThemes,
} from '../../modules/theme-presets';
import { contrastRatio, normalizeHex, shiftShade } from '../../modules/theme-tokens';
import type {
  Language,
  ThemeExtrasSettings,
  ThemeScheduleSettings,
  UserSettings,
} from '../../types';
import { Icons } from '../../ui/icons';
import { CopyKey, formatNum, UI_COPY } from '../copy';
import {
  uiBadge,
  uiBanner,
  uiButton,
  uiDisclosure,
  uiSegmented,
  uiSelect,
  uiToggleRow,
} from '../ui/components';
import type { ToastManager } from '../ui/toast';

type GalleryFilter = 'all' | 'dark' | 'light' | 'mine';

export interface ThemesEditorDeps {
  mountEl: HTMLElement;
  getLang: () => Language;
  toast: ToastManager;
}

export interface ThemesEditorController {
  applyLocale(): void;
  syncFromSettings(settings: UserSettings): void;
  clearLiveDraft(): Promise<void>;
  getAllThemes(): IgTheme[];
}

export const CLASSIC_THEME_PRESET_IDS = [
  'default',
  'amoled',
  'tokyo_night',
  'cyberpunk',
  'sunset',
  'sakura',
] as const;

const COLOR_ROLE_KEYS: Array<[keyof IgThemeColors, CopyKey]> = [
  ['background', 'thRoleBackground'],
  ['surface', 'thRoleSurface'],
  ['elevated', 'thRoleElevated'],
  ['highlight', 'thRoleHighlight'],
  ['separator', 'thRoleSeparator'],
  ['textPrimary', 'thRoleTextPrimary'],
  ['textSecondary', 'thRoleTextSecondary'],
  ['link', 'thRoleLink'],
  ['accent', 'thRoleAccent'],
  ['accentText', 'thRoleAccentText'],
];

export async function initThemesEditor(deps: ThemesEditorDeps): Promise<ThemesEditorController> {
  const { mountEl, getLang, toast } = deps;
  const c = (k: CopyKey): string => UI_COPY[getLang()][k];

  let userThemes: IgTheme[] = await readUserThemes();
  let filter: GalleryFilter = 'all';
  let activeThemeId: string = SettingsManager.get().theme || 'default';
  let draft: IgTheme = cloneTheme(resolveThemeById(activeThemeId, userThemes));
  let isDirty = false;
  let draftPushTimer: number | null = null;

  // Clear any stale live draft left over from an earlier session
  await chrome.storage.local.remove(LIVE_THEME_DRAFT_KEY).catch(() => {});

  const galleryHost = document.createElement('div');
  galleryHost.className = 'radar-report-stack';

  const editorHost = document.createElement('div');
  editorHost.className = 'radar-report-stack';

  const scheduleHost = document.createElement('div');
  scheduleHost.className = 'radar-report-stack';

  const extrasHost = document.createElement('div');
  extrasHost.className = 'radar-report-stack';

  mountEl.replaceChildren(galleryHost, editorHost, scheduleHost, extrasHost);

  // References for fast in-place preview & contrast updates without losing picker focus
  let previewCardEl: HTMLElement | null = null;
  let contrastHostEl: HTMLElement | null = null;
  let shadeHoverChipEl: HTMLElement | null = null;
  let shadePressedChipEl: HTMLElement | null = null;
  let scaleValueEl: HTMLElement | null = null;
  let nameInputEl: HTMLInputElement | null = null;

  const pushLiveDraft = (theme: IgTheme | null) => {
    if (draftPushTimer !== null) window.clearTimeout(draftPushTimer);
    draftPushTimer = window.setTimeout(() => {
      draftPushTimer = null;
      if (theme) {
        chrome.storage.local.set({ [LIVE_THEME_DRAFT_KEY]: theme }).catch(() => {});
      } else {
        chrome.storage.local.remove(LIVE_THEME_DRAFT_KEY).catch(() => {});
      }
    }, 60);
  };

  const selectTheme = async (id: string) => {
    activeThemeId = id;
    draft = cloneTheme(resolveThemeById(id, userThemes));
    isDirty = false;
    pushLiveDraft(null);
    await SettingsManager.set({ theme: id });
    renderGallery();
    renderEditor();
  };

  // ── 1. Preset & User Theme Swatch Gallery ─────────────────────────────────
  const renderGallery = () => {
    galleryHost.replaceChildren();
    const lang = getLang();

    const filterRow = document.createElement('div');
    filterRow.className = 'radar-chip-row';
    const filters: Array<[GalleryFilter, CopyKey]> = [
      ['all', 'thFltAll'],
      ['dark', 'thFltDark'],
      ['light', 'thFltLight'],
      ['mine', 'thFltMine'],
    ];

    for (const [fId, fKey] of filters) {
      const count =
        fId === 'mine'
          ? userThemes.length
          : fId === 'dark'
            ? [...BUILT_IN_IG_THEMES, ...userThemes].filter((t) => t.base === 'dark').length
            : fId === 'light'
              ? [...BUILT_IN_IG_THEMES, ...userThemes].filter((t) => t.base === 'light').length
              : BUILT_IN_IG_THEMES.length + userThemes.length;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `topic-chip${filter === fId ? ' selected' : ''}`;
      btn.textContent = `${c(fKey)} (${formatNum(count, lang)})`;
      btn.addEventListener('click', () => {
        filter = fId;
        renderGallery();
      });
      filterRow.appendChild(btn);
    }
    galleryHost.appendChild(filterRow);

    const allList =
      filter === 'mine'
        ? userThemes
        : [...BUILT_IN_IG_THEMES, ...userThemes].filter((t) =>
            filter === 'all' ? true : t.base === filter
          );

    if (allList.length === 0) {
      const emptyCard = document.createElement('div');
      emptyCard.className = 'info-card muted';
      const p = document.createElement('p');
      p.className = 'info-sub';
      p.textContent = c('thMineEmpty');
      emptyCard.appendChild(p);
      galleryHost.appendChild(emptyCard);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'swatch-grid th-gallery-grid';
    for (const item of allList) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `swatch-card th-swatch-item${activeThemeId === item.id ? ' selected' : ''}`;
      card.dataset.theme = item.id;

      // 3-colour swatch: background | surface | accent
      const tri = document.createElement('span');
      tri.className = 'th-tri-swatch';
      tri.setAttribute('aria-hidden', 'true');
      const s1 = document.createElement('span');
      s1.style.background = item.colors.background;
      const s2 = document.createElement('span');
      s2.style.background = item.colors.surface;
      const s3 = document.createElement('span');
      s3.style.background = item.colors.accent;
      tri.append(s1, s2, s3);

      const lbl = document.createElement('span');
      lbl.className = 'th-swatch-label';
      lbl.textContent = item.name[lang];

      card.append(tri, lbl);
      card.addEventListener('click', () => void selectTheme(item.id));
      grid.appendChild(card);
    }
    galleryHost.appendChild(grid);
  };

  // ── 2. Live Post Preview & Contrast Checker ───────────────────────────────
  const syncLivePreviewAndContrast = () => {
    const lang = getLang();
    const cl = draft.colors;
    const isDark = draft.base === 'dark';

    if (shadeHoverChipEl) {
      shadeHoverChipEl.style.background = shiftShade(cl.accent, isDark ? 0.12 : -0.1);
    }
    if (shadePressedChipEl) {
      shadePressedChipEl.style.background = shiftShade(cl.accent, isDark ? 0.2 : -0.18);
    }

    if (previewCardEl) {
      const radiusPx =
        draft.radius === 'round' ? '18px' : draft.radius === 'soft' ? '12px' : '8px';
      const scale = draft.fontScale || 1;
      previewCardEl.style.background = cl.background;
      previewCardEl.style.color = cl.textPrimary;
      previewCardEl.style.borderColor = cl.separator;
      previewCardEl.style.borderRadius = radiusPx;
      previewCardEl.style.fontSize = `${Math.round(12.5 * scale * 10) / 10}px`;
      previewCardEl.style.padding = draft.density === 'compact' ? '10px' : '14px';
      previewCardEl.style.fontFamily =
        draft.font === 'plex-arabic'
          ? '"IBM Plex Sans Arabic", system-ui, sans-serif'
          : draft.font === 'system'
            ? 'system-ui, -apple-system, sans-serif'
            : 'inherit';

      const surfBox = previewCardEl.querySelector<HTMLElement>('.th-prev-surface');
      if (surfBox) {
        surfBox.style.background = cl.surface;
        surfBox.style.borderColor = cl.separator;
        surfBox.style.borderRadius = radiusPx;
      }

      const mediaBox = previewCardEl.querySelector<HTMLElement>('.th-prev-media');
      if (mediaBox) {
        mediaBox.style.background = `linear-gradient(135deg, ${cl.elevated}, ${cl.highlight})`;
        mediaBox.style.borderColor = cl.separator;
        mediaBox.style.borderRadius = draft.radius === 'round' ? '14px' : '6px';
      }

      const btnEl = previewCardEl.querySelector<HTMLElement>('.th-prev-btn');
      if (btnEl) {
        btnEl.style.background = cl.accent;
        btnEl.style.color = cl.accentText;
        btnEl.style.borderRadius = draft.radius === 'round' ? '999px' : '8px';
      }

      previewCardEl.querySelectorAll<HTMLElement>('.th-prev-sec').forEach((el) => {
        el.style.color = cl.textSecondary;
      });
      previewCardEl.querySelectorAll<HTMLElement>('.th-prev-link').forEach((el) => {
        el.style.color = cl.link;
      });
    }

    if (contrastHostEl) {
      contrastHostEl.replaceChildren();
      const checks: Array<{ label: string; ratio: number }> = [
        {
          label: `${c('thRoleTextPrimary')} / ${c('thRoleBackground')}`,
          ratio: contrastRatio(cl.textPrimary, cl.background),
        },
        {
          label: `${c('thRoleTextPrimary')} / ${c('thRoleSurface')}`,
          ratio: contrastRatio(cl.textPrimary, cl.surface),
        },
        {
          label: `${c('thRoleTextSecondary')} / ${c('thRoleBackground')}`,
          ratio: contrastRatio(cl.textSecondary, cl.background),
        },
      ];
      const failing = checks.filter((x) => x.ratio < 4.5);
      if (failing.length === 0) {
        const minR = Math.min(...checks.map((x) => x.ratio));
        contrastHostEl.appendChild(
          uiBadge(`${c('thContrastOk')} (${formatNum(Math.round(minR * 10) / 10, lang)}:1)`, 'success')
        );
      } else {
        const detail = failing
          .map((f) => `${f.label} (${formatNum(Math.round(f.ratio * 10) / 10, lang)}:1)`)
          .join(' · ');
        contrastHostEl.appendChild(
          uiBanner({
            text: `${c('thContrastWarn')} ${detail}`,
            tone: 'warning',
          })
        );
      }
    }
  };

  // ── 3. Full Theme Studio Editor ───────────────────────────────────────────
  const saveAsUserTheme = async (asNewCopy: boolean) => {
    const lang = getLang();
    const rawTitle = nameInputEl?.value.trim() || draft.name[lang] || 'Custom';
    const isExistingUser = draft.id.startsWith('user:') && !asNewCopy;
    const nextId = isExistingUser
      ? draft.id
      : `user:${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const saved: IgTheme = {
      ...cloneTheme(draft),
      id: nextId,
      name: isExistingUser
        ? {
            ar: lang === 'ar' ? rawTitle : draft.name.ar || rawTitle,
            en: lang === 'en' ? rawTitle : draft.name.en || rawTitle,
          }
        : { ar: rawTitle, en: rawTitle },
    };

    const nextList = [saved, ...userThemes.filter((t) => t.id !== nextId)];
    userThemes = nextList;
    await writeUserThemes(nextList);
    activeThemeId = nextId;
    draft = cloneTheme(saved);
    isDirty = false;
    pushLiveDraft(null);
    await SettingsManager.set({ theme: nextId });
    toast.showKey('thSavedToast', 'success');
    renderGallery();
    renderEditor();
    renderSchedule();
  };

  const renderEditor = () => {
    editorHost.replaceChildren();
    const lang = getLang();
    const isUserTheme = draft.id.startsWith('user:');

    const studioBody: Node[] = [];

    // Mock Instagram Post Live Preview Card
    const prevWrap = document.createElement('div');
    prevWrap.className = 'th-preview-card';
    previewCardEl = prevWrap;

    const prevSurf = document.createElement('div');
    prevSurf.className = 'th-prev-surface';

    const prevHead = document.createElement('div');
    prevHead.className = 'ui-card-head';
    const authorWrap = document.createElement('div');
    authorWrap.className = 'radar-chip-row';
    const avatarDot = document.createElement('span');
    avatarDot.className = 'th-prev-avatar';
    const authorTxt = document.createElement('b');
    authorTxt.textContent = c('thPreviewHandle');
    const subTime = document.createElement('span');
    subTime.className = 'th-prev-sec';
    subTime.textContent = `· ${c('thPreviewAuthor')}`;
    authorWrap.append(avatarDot, authorTxt, subTime);

    const followBtn = document.createElement('span');
    followBtn.className = 'th-prev-btn';
    followBtn.textContent = c('thPreviewFollow');
    prevHead.append(authorWrap, followBtn);

    const mediaBox = document.createElement('div');
    mediaBox.className = 'th-prev-media';
    const mediaTag = document.createElement('span');
    mediaTag.className = 'th-prev-link';
    mediaTag.textContent = `#${draft.id.replace(/^user:/, '')}`;
    mediaBox.appendChild(mediaTag);

    const cap = document.createElement('p');
    cap.className = 'th-prev-caption';
    cap.textContent = c('thPreviewCaption');

    const cmt = document.createElement('p');
    cmt.className = 'th-prev-sec th-prev-comment';
    cmt.textContent = c('thPreviewComment');

    prevSurf.append(prevHead, mediaBox, cap, cmt);
    prevWrap.appendChild(prevSurf);
    studioBody.push(prevWrap);

    // Automatic WCAG Contrast Banner
    const contrastBox = document.createElement('div');
    contrastHostEl = contrastBox;
    studioBody.push(contrastBox);

    // Base Mode (Dark / Light)
    const baseField = document.createElement('div');
    baseField.className = 'field';
    const baseLbl = document.createElement('span');
    baseLbl.className = 'field-label';
    baseLbl.textContent = c('thBaseLabel');
    baseField.append(
      baseLbl,
      uiSegmented<'dark' | 'light'>({
        options: [
          { value: 'dark', label: c('thBaseDark') },
          { value: 'light', label: c('thBaseLight') },
        ],
        value: draft.base,
        onChange: (nextBase) => {
          draft.base = nextBase;
          isDirty = true;
          pushLiveDraft(draft);
          syncLivePreviewAndContrast();
        },
      })
    );
    studioBody.push(baseField);

    // Per-role Colour Pickers
    const colorGrid = document.createElement('div');
    colorGrid.className = 'th-color-grid';
    for (const [roleKey, labelKey] of COLOR_ROLE_KEYS) {
      const cell = document.createElement('label');
      cell.className = 'th-color-cell';
      const txt = document.createElement('span');
      txt.className = 'th-color-lbl';
      txt.textContent = c(labelKey);

      const picker = document.createElement('input');
      picker.type = 'color';
      picker.className = 'color-input';
      picker.value = normalizeHex(draft.colors[roleKey]);
      picker.addEventListener('input', () => {
        draft.colors[roleKey] = normalizeHex(picker.value, draft.colors[roleKey]);
        isDirty = true;
        pushLiveDraft(draft);
        syncLivePreviewAndContrast();
      });

      cell.append(txt, picker);
      colorGrid.appendChild(cell);
    }
    studioBody.push(colorGrid);

    // Derived Hover & Pressed Accent Shades
    const shadeRow = document.createElement('div');
    shadeRow.className = 'inline-field';
    const shadeLbl = document.createElement('span');
    shadeLbl.className = 'row-sub';
    shadeLbl.textContent = c('thDerivedShades');
    const shadeSwatches = document.createElement('div');
    shadeSwatches.className = 'radar-chip-row';
    const hoverChip = document.createElement('span');
    hoverChip.className = 'th-shade-pill';
    shadeHoverChipEl = hoverChip;
    const pressedChip = document.createElement('span');
    pressedChip.className = 'th-shade-pill';
    shadePressedChipEl = pressedChip;
    shadeSwatches.append(hoverChip, pressedChip);
    shadeRow.append(shadeLbl, shadeSwatches);
    studioBody.push(shadeRow);

    // Corner Rounding, Font, Font Scale, Density, Contrast
    const radField = document.createElement('div');
    radField.className = 'field';
    const radLbl = document.createElement('span');
    radLbl.className = 'field-label';
    radLbl.textContent = c('thRadiusLabel');
    radField.append(
      radLbl,
      uiSegmented<'default' | 'soft' | 'round'>({
        options: [
          { value: 'default', label: c('thRadiusDefault') },
          { value: 'soft', label: c('thRadiusSoft') },
          { value: 'round', label: c('thRadiusRound') },
        ],
        value: draft.radius || 'default',
        onChange: (val) => {
          draft.radius = val;
          isDirty = true;
          pushLiveDraft(draft);
          syncLivePreviewAndContrast();
        },
      })
    );
    studioBody.push(radField);

    const fontField = document.createElement('div');
    fontField.className = 'field';
    const fontLbl = document.createElement('span');
    fontLbl.className = 'field-label';
    fontLbl.textContent = c('thFontLabel');
    fontField.append(
      fontLbl,
      uiSegmented<'instagram' | 'system' | 'plex-arabic'>({
        options: [
          { value: 'instagram', label: c('thFontIg') },
          { value: 'system', label: c('thFontSystem') },
          { value: 'plex-arabic', label: c('thFontPlex') },
        ],
        value: draft.font || 'instagram',
        onChange: (val) => {
          draft.font = val;
          isDirty = true;
          pushLiveDraft(draft);
          syncLivePreviewAndContrast();
        },
      })
    );
    studioBody.push(fontField);

    const scaleField = document.createElement('div');
    scaleField.className = 'field';
    const scaleHead = document.createElement('div');
    scaleHead.className = 'range-head';
    const scaleLbl = document.createElement('span');
    scaleLbl.className = 'field-label';
    scaleLbl.textContent = c('thScaleLabel');
    const scaleVal = document.createElement('span');
    scaleVal.className = 'row-sub';
    scaleVal.textContent = `${formatNum(Math.round((draft.fontScale || 1) * 100), lang)}%`;
    scaleValueEl = scaleVal;
    scaleHead.append(scaleLbl, scaleVal);

    const scaleInput = document.createElement('input');
    scaleInput.type = 'range';
    scaleInput.className = 'range-input';
    scaleInput.min = '90';
    scaleInput.max = '120';
    scaleInput.step = '5';
    scaleInput.value = String(Math.round((draft.fontScale || 1) * 100));
    scaleInput.addEventListener('input', () => {
      const pct = Number(scaleInput.value) || 100;
      draft.fontScale = pct / 100;
      if (scaleValueEl) {
        scaleValueEl.textContent = `${formatNum(pct, getLang())}%`;
      }
      isDirty = true;
      pushLiveDraft(draft);
      syncLivePreviewAndContrast();
    });
    scaleField.append(scaleHead, scaleInput);
    studioBody.push(scaleField);

    const densContrastGrid = document.createElement('div');
    densContrastGrid.className = 'now-quick-grid';

    const densCol = document.createElement('div');
    densCol.className = 'field';
    const densLbl = document.createElement('span');
    densLbl.className = 'field-label';
    densLbl.textContent = c('thDensityLabel');
    densCol.append(
      densLbl,
      uiSegmented<'default' | 'compact'>({
        options: [
          { value: 'default', label: c('thDensityDefault') },
          { value: 'compact', label: c('thDensityCompact') },
        ],
        value: draft.density || 'default',
        onChange: (val) => {
          draft.density = val;
          isDirty = true;
          pushLiveDraft(draft);
          syncLivePreviewAndContrast();
        },
      })
    );

    const conCol = document.createElement('div');
    conCol.className = 'field';
    const conLbl = document.createElement('span');
    conLbl.className = 'field-label';
    conLbl.textContent = c('thContrastModeLbl');
    conCol.append(
      conLbl,
      uiSegmented<'normal' | 'high'>({
        options: [
          { value: 'normal', label: c('thContrastNormal') },
          { value: 'high', label: c('thContrastHigh') },
        ],
        value: draft.contrast || 'normal',
        onChange: (val) => {
          draft.contrast = val;
          isDirty = true;
          pushLiveDraft(draft);
          syncLivePreviewAndContrast();
        },
      })
    );
    densContrastGrid.append(densCol, conCol);
    studioBody.push(densContrastGrid);

    // Theme Name + Save / Duplicate / Rename / Delete / Reset / Export / Import
    const nameField = document.createElement('div');
    nameField.className = 'field';
    const nameLbl = document.createElement('label');
    nameLbl.className = 'field-label';
    nameLbl.textContent = c('thNameLabel');
    const nInput = document.createElement('input');
    nInput.type = 'text';
    nInput.className = 'input-ctrl';
    nInput.maxLength = 40;
    nInput.dir = 'auto';
    nInput.value = draft.name[lang];
    nameInputEl = nInput;
    nameField.append(nameLbl, nInput);
    studioBody.push(nameField);

    const actWrap = document.createElement('div');
    actWrap.className = 'radar-chip-row';

    if (isUserTheme) {
      actWrap.append(
        uiButton({
          label: c('thBtnUpdateMine'),
          variant: 'primary',
          size: 'sm',
          onClick: () => void saveAsUserTheme(false),
        }),
        uiButton({
          label: c('thBtnDuplicate'),
          variant: 'secondary',
          size: 'sm',
          onClick: () => void saveAsUserTheme(true),
        }),
        uiButton({
          label: c('thBtnDelete'),
          iconSvg: Icons.trash,
          variant: 'danger',
          size: 'sm',
          onClick: async () => {
            const nextList = userThemes.filter((t) => t.id !== draft.id);
            userThemes = nextList;
            await writeUserThemes(nextList);
            toast.showKey('thDeletedToast', 'info');
            await selectTheme('default');
            renderSchedule();
          },
        })
      );
    } else {
      actWrap.append(
        uiButton({
          label: c('thBtnSaveMine'),
          variant: 'primary',
          size: 'sm',
          onClick: () => void saveAsUserTheme(true),
        }),
        uiButton({
          label: c('thBtnDuplicate'),
          variant: 'secondary',
          size: 'sm',
          onClick: () => void saveAsUserTheme(true),
        })
      );
    }

    actWrap.appendChild(
      uiButton({
        label: c('thBtnResetDraft'),
        iconSvg: Icons.refresh,
        variant: 'ghost',
        size: 'sm',
        onClick: () => {
          draft = cloneTheme(resolveThemeById(activeThemeId, userThemes));
          isDirty = false;
          pushLiveDraft(null);
          renderEditor();
        },
      })
    );

    const impInput = document.createElement('input');
    impInput.type = 'file';
    impInput.accept = 'application/json,.json';
    impInput.hidden = true;
    impInput.addEventListener('change', async () => {
      const f = impInput.files?.[0];
      impInput.value = '';
      if (!f) return;
      try {
        const imported = parseImportedThemesJson(await f.text());
        userThemes = [...imported, ...userThemes];
        await writeUserThemes(userThemes);
        toast.showKey('thImportedToast', 'success');
        await selectTheme(imported[0].id);
        renderSchedule();
      } catch {
        toast.showKey('importBad', 'error');
      }
    });

    actWrap.append(
      uiButton({
        label: c('thBtnExportJson'),
        iconSvg: Icons.download,
        variant: 'secondary',
        size: 'sm',
        onClick: () => {
          const payload = userThemes.length > 0 ? userThemes : [draft];
          const json = exportThemesBundleJson(payload);
          const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `socialmod_themes_${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
          toast.showKey('thExportedToast', 'success');
        },
      }),
      uiButton({
        label: c('thBtnImportJson'),
        iconSvg: Icons.upload,
        variant: 'ghost',
        size: 'sm',
        onClick: () => impInput.click(),
      }),
      impInput
    );
    studioBody.push(actWrap);

    const details = uiDisclosure(c('thEditorTitle'), studioBody, isDirty || isUserTheme);
    details.classList.add('info-card');
    editorHost.appendChild(details);
    syncLivePreviewAndContrast();
  };

  // ── 4. Theme Schedule (Off / System / Time of Day) ────────────────────────
  const renderSchedule = () => {
    scheduleHost.replaceChildren();
    const lang = getLang();
    const sched: ThemeScheduleSettings = SettingsManager.get().themeSchedule;
    const allChoices = [...BUILT_IN_IG_THEMES, ...userThemes].map((t) => ({
      value: t.id,
      label: t.name[lang],
    }));

    const card = document.createElement('div');
    card.className = 'info-card';
    const title = document.createElement('span');
    title.className = 'field-label';
    title.textContent = c('thScheduleTitle');
    card.appendChild(title);

    card.appendChild(
      uiSegmented<'off' | 'system' | 'time'>({
        options: [
          { value: 'off', label: c('thSchedOff') },
          { value: 'system', label: c('thSchedSystem') },
          { value: 'time', label: c('thSchedTime') },
        ],
        value: sched.mode,
        onChange: async (mode) => {
          const cur = SettingsManager.get().themeSchedule;
          await SettingsManager.set({ themeSchedule: { ...cur, mode } });
          renderSchedule();
        },
      })
    );

    if (sched.mode !== 'off') {
      const selectsGrid = document.createElement('div');
      selectsGrid.className = 'now-quick-grid';

      const lightCol = document.createElement('div');
      lightCol.className = 'field';
      const lLbl = document.createElement('span');
      lLbl.className = 'row-sub';
      lLbl.textContent = c('thSchedLight');
      lightCol.append(
        lLbl,
        uiSelect({
          options: allChoices,
          value: sched.light,
          ariaLabel: c('thSchedLight'),
          onChange: (light) => {
            const cur = SettingsManager.get().themeSchedule;
            void SettingsManager.set({ themeSchedule: { ...cur, light } });
          },
        })
      );

      const darkCol = document.createElement('div');
      darkCol.className = 'field';
      const dLbl = document.createElement('span');
      dLbl.className = 'row-sub';
      dLbl.textContent = c('thSchedDark');
      darkCol.append(
        dLbl,
        uiSelect({
          options: allChoices,
          value: sched.dark,
          ariaLabel: c('thSchedDark'),
          onChange: (dark) => {
            const cur = SettingsManager.get().themeSchedule;
            void SettingsManager.set({ themeSchedule: { ...cur, dark } });
          },
        })
      );

      selectsGrid.append(lightCol, darkCol);
      card.appendChild(selectsGrid);

      if (sched.mode === 'time') {
        const timeRow = document.createElement('div');
        timeRow.className = 'time-row';
        const fromLbl = document.createElement('span');
        fromLbl.className = 'row-sub';
        fromLbl.textContent = c('lblFrom');
        const fromIn = document.createElement('input');
        fromIn.type = 'time';
        fromIn.className = 'input-ctrl time-input ltr';
        fromIn.dir = 'ltr';
        fromIn.value = sched.from || '07:00';
        fromIn.addEventListener('change', () => {
          const cur = SettingsManager.get().themeSchedule;
          void SettingsManager.set({ themeSchedule: { ...cur, from: fromIn.value || '07:00' } });
        });

        const toLbl = document.createElement('span');
        toLbl.className = 'row-sub';
        toLbl.textContent = c('lblTo');
        const toIn = document.createElement('input');
        toIn.type = 'time';
        toIn.className = 'input-ctrl time-input ltr';
        toIn.dir = 'ltr';
        toIn.value = sched.to || '19:00';
        toIn.addEventListener('change', () => {
          const cur = SettingsManager.get().themeSchedule;
          void SettingsManager.set({ themeSchedule: { ...cur, to: toIn.value || '19:00' } });
        });

        timeRow.append(fromLbl, fromIn, toLbl, toIn);
        card.appendChild(timeRow);
      }
    }

    scheduleHost.appendChild(card);
  };

  // ── 5. Per-Element Page Extras (Section 8b.2) ─────────────────────────────
  const renderExtras = () => {
    extrasHost.replaceChildren();
    const ex: ThemeExtrasSettings = SettingsManager.get().themeExtras;

    const field = document.createElement('div');
    field.className = 'field';
    const lbl = document.createElement('span');
    lbl.className = 'field-label';
    lbl.textContent = c('thExtrasTitle');
    field.appendChild(lbl);

    const group = document.createElement('div');
    group.className = 'card-group';

    const toggleDefs: Array<[keyof ThemeExtrasSettings, CopyKey, CopyKey]> = [
      ['hideLikeCounts', 'thExHideLikes', 'thExHideLikesSub'],
      ['roundedMedia', 'thExRoundedMedia', 'thExRoundedMediaSub'],
      ['largerCaptions', 'thExLargerCaptions', 'thExLargerCaptionsSub'],
      ['accentStoryRings', 'thExAccentRings', 'thExAccentRingsSub'],
      ['reduceMotion', 'thExReduceMotion', 'thExReduceMotionSub'],
    ];

    for (const [key, titleKey, subKey] of toggleDefs) {
      const { row } = uiToggleRow({
        title: c(titleKey),
        sub: c(subKey),
        checked: Boolean(ex[key]),
        onChange: (checked) => {
          const cur = SettingsManager.get().themeExtras;
          void SettingsManager.set({ themeExtras: { ...cur, [key]: checked } });
        },
      });
      group.appendChild(row);
    }

    field.appendChild(group);
    extrasHost.appendChild(field);
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[USER_THEMES_STORAGE_KEY]) {
      void readUserThemes().then((list) => {
        userThemes = list;
        renderGallery();
        renderSchedule();
      });
    }
  });

  renderGallery();
  renderEditor();
  renderSchedule();
  renderExtras();

  return {
    applyLocale() {
      renderGallery();
      renderEditor();
      renderSchedule();
      renderExtras();
    },
    syncFromSettings(next: UserSettings) {
      if (next.theme !== activeThemeId) {
        activeThemeId = next.theme || 'default';
        if (!isDirty) {
          draft = cloneTheme(resolveThemeById(activeThemeId, userThemes));
          renderEditor();
        }
        renderGallery();
      }
      renderSchedule();
      renderExtras();
    },
    async clearLiveDraft() {
      isDirty = false;
      await chrome.storage.local.remove(LIVE_THEME_DRAFT_KEY).catch(() => {});
      activeThemeId = SettingsManager.get().theme || 'default';
      draft = cloneTheme(resolveThemeById(activeThemeId, userThemes));
      renderGallery();
      renderEditor();
    },
    getAllThemes() {
      return [...BUILT_IN_IG_THEMES, ...userThemes];
    },
  };
}
