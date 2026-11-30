import { SettingsManager } from '../../core/settings';
import { CommentBank } from '../../radar/comment-bank';
import type { RadarToolKind, SavedRadarTool } from '../../radar/types';
import { RadarVault } from '../../radar/vault';
import type { Language, UserSettings } from '../../types';
import { Icons } from '../../ui/icons';
import { CopyKey, formatClockTime, formatCompactNum, formatNum, UI_COPY } from '../copy';
import {
  uiBadge,
  uiBanner,
  uiButton,
  uiEmptyState,
  uiIconButton,
} from '../ui/components';
import type { ToastManager } from '../ui/toast';

type ToolFilter = 'all' | 'starred' | 'tools' | 'ai' | 'apps' | 'trends';

export interface LibraryViewDeps {
  toolsPane: HTMLElement;
  bankPane: HTMLElement;
  historyPane: HTMLElement;
  getLang: () => Language;
  toast: ToastManager;
  onOpenReport: (reportKey: string) => void;
}

export interface LibraryViewController {
  applyLocale(): void;
  syncFromSettings(settings: UserSettings): void;
  exportToolsCsv(): void;
  exportBankJson(): void;
}

function safeHref(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

const KIND_KEY_MAP: Record<RadarToolKind, CopyKey> = {
  tool: 'kindTool',
  ai_model: 'kindAiModel',
  website: 'kindWebsite',
  app: 'kindApp',
  repo: 'kindRepo',
  prompt: 'kindPrompt',
  product: 'kindProduct',
  trend: 'kindTrend',
};

export function initLibraryView(deps: LibraryViewDeps): LibraryViewController {
  const { toolsPane, bankPane, historyPane, getLang, toast, onOpenReport } = deps;
  const c = (k: CopyKey): string => UI_COPY[getLang()][k];

  let toolQuery = '';
  let toolFilter: ToolFilter = 'all';
  let bankNicheId = 'comedy';
  let bankQuery = '';
  let showNewNicheForm = false;

  const downloadBlob = (content: string, mime: string, filename: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const exportToolsCsv = () => {
    const csv = RadarVault.exportToolsCsv();
    downloadBlob(
      csv,
      'text/csv;charset=utf-8',
      `socialmod_tools_${new Date().toISOString().slice(0, 10)}.csv`
    );
    toast.showKey('libCsvExported', 'success');
  };

  const exportBankJson = () => {
    const json = CommentBank.exportJson();
    downloadBlob(
      json,
      'application/json;charset=utf-8',
      `socialmod_comment_bank_${new Date().toISOString().slice(0, 10)}.json`
    );
    toast.showKey('libBankExported', 'success');
  };

  // ── 1. Tools Vault Pane ───────────────────────────────────────────────────
  let toolsListEl: HTMLElement | null = null;

  const buildSavedToolCard = (t: SavedRadarTool): HTMLElement => {
    const card = document.createElement('div');
    card.className = 'info-card radar-tool-item';

    const head = document.createElement('div');
    head.className = 'ui-card-head';

    const left = document.createElement('div');
    left.className = 'radar-chip-row';
    const nameEl = document.createElement('b');
    nameEl.className = 'row-title';
    nameEl.textContent = t.name;
    const kindKey = KIND_KEY_MAP[t.kind];
    left.append(nameEl, uiBadge(kindKey ? c(kindKey) : t.kind, 'accent'));

    const actions = document.createElement('div');
    actions.className = 'ui-card-actions';

    const starBtn = uiIconButton({
      iconSvg: t.starred ? Icons.starFilled : Icons.star,
      label: c('radarStarAria'),
      active: Boolean(t.starred),
      onClick: () => void RadarVault.toggleStarTool(t.id),
    });

    const delBtn = uiIconButton({
      iconSvg: Icons.trash,
      label: c('radarDeleteAria'),
      onClick: () => void RadarVault.deleteTool(t.id),
    });

    actions.append(starBtn, delBtn);
    head.append(left, actions);
    card.appendChild(head);

    if (t.summary) {
      const desc = document.createElement('p');
      desc.className = 'info-sub';
      desc.dir = 'auto';
      desc.textContent = t.summary;
      card.appendChild(desc);
    }

    const links = document.createElement('div');
    links.className = 'radar-chip-row';

    const validUrl = safeHref(t.url);
    if (validUrl) {
      const openA = document.createElement('a');
      openA.className = 'ui-btn ui-btn-primary ui-btn-sm radar-ext-link';
      openA.href = validUrl;
      openA.target = '_blank';
      openA.rel = 'noopener noreferrer';
      const lbl = document.createElement('span');
      lbl.textContent = c('radarOpenLink');
      const ic = document.createElement('span');
      ic.className = 'ui-btn-icon';
      ic.innerHTML = Icons.external;
      openA.append(lbl, ic);
      links.appendChild(openA);
    }

    const searchA = document.createElement('a');
    searchA.className = 'ui-btn ui-btn-secondary ui-btn-sm radar-ext-link';
    searchA.href = `https://www.google.com/search?q=${encodeURIComponent(t.searchQuery || t.name)}`;
    searchA.target = '_blank';
    searchA.rel = 'noopener noreferrer';
    const sIc = document.createElement('span');
    sIc.className = 'ui-btn-icon';
    sIc.innerHTML = Icons.search;
    const sLbl = document.createElement('span');
    sLbl.textContent = c('radarSearchWeb');
    searchA.append(sIc, sLbl);
    links.appendChild(searchA);

    const postHref = safeHref(t.postUrl);
    if (postHref) {
      const postA = document.createElement('a');
      postA.className = 'inline-link radar-from-post';
      postA.href = postHref;
      postA.target = '_blank';
      postA.rel = 'noopener noreferrer';
      postA.textContent = `${c('libFromPost')} @${t.ownerUsername}`;
      links.appendChild(postA);
    }

    card.appendChild(links);
    return card;
  };

  const paintToolsList = () => {
    if (!toolsListEl) return;
    toolsListEl.replaceChildren();
    const allTools = RadarVault.getTools();
    const q = toolQuery.trim().toLowerCase();

    const filtered = allTools.filter((t) => {
      if (toolFilter === 'starred' && !t.starred) return false;
      if (toolFilter === 'tools' && t.kind !== 'tool' && t.kind !== 'website' && t.kind !== 'product') return false;
      if (toolFilter === 'ai' && t.kind !== 'ai_model' && t.kind !== 'prompt') return false;
      if (toolFilter === 'apps' && t.kind !== 'app' && t.kind !== 'repo') return false;
      if (toolFilter === 'trends' && t.kind !== 'trend') return false;
      if (q && !`${t.name} ${t.summary} ${t.ownerUsername} ${t.kind}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (filtered.length === 0) {
      toolsListEl.appendChild(
        uiEmptyState({
          iconSvg: Icons.library,
          title: c('subToolsVault'),
          description: c('libEmptyTools'),
        })
      );
      return;
    }

    for (const item of filtered) {
      toolsListEl.appendChild(buildSavedToolCard(item));
    }
  };

  const renderToolsPane = () => {
    toolsPane.replaceChildren();

    const topRow = document.createElement('div');
    topRow.className = 'lib-top-bar';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'search-bar lib-search-grow';
    const searchIcon = document.createElement('span');
    searchIcon.className = 'ui-btn-icon';
    searchIcon.innerHTML = Icons.search;
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'search-bar-input';
    searchInput.dir = 'auto';
    searchInput.placeholder = c('libSearchTools');
    searchInput.value = toolQuery;
    searchInput.addEventListener('input', () => {
      toolQuery = searchInput.value;
      paintToolsList();
    });
    searchWrap.append(searchIcon, searchInput);

    const exportBtn = uiButton({
      label: c('libExportCsv'),
      iconSvg: Icons.download,
      variant: 'secondary',
      size: 'sm',
      onClick: exportToolsCsv,
    });
    topRow.append(searchWrap, exportBtn);
    toolsPane.appendChild(topRow);

    const filterRow = document.createElement('div');
    filterRow.className = 'radar-chip-row';
    const filters: Array<[ToolFilter, CopyKey]> = [
      ['all', 'libFltAll'],
      ['starred', 'libFltStar'],
      ['tools', 'libFltTools'],
      ['ai', 'libFltAi'],
      ['apps', 'libFltApps'],
      ['trends', 'libFltTrends'],
    ];

    for (const [fKey, lblKey] of filters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `topic-chip${toolFilter === fKey ? ' selected' : ''}`;
      btn.textContent = c(lblKey);
      btn.addEventListener('click', () => {
        toolFilter = fKey;
        filterRow.querySelectorAll('.topic-chip').forEach((el) => el.classList.remove('selected'));
        btn.classList.add('selected');
        paintToolsList();
      });
      filterRow.appendChild(btn);
    }
    toolsPane.appendChild(filterRow);

    const listEl = document.createElement('div');
    listEl.className = 'radar-list-stack';
    toolsListEl = listEl;
    toolsPane.appendChild(listEl);
    paintToolsList();
  };

  // ── 2. Comment Bank Pane ──────────────────────────────────────────────────
  let bankListEl: HTMLElement | null = null;

  const paintBankList = () => {
    if (!bankListEl) return;
    bankListEl.replaceChildren();
    const lang = getLang();
    const items = CommentBank.getByNiche(bankNicheId);
    const q = bankQuery.trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (x) => x.text.toLowerCase().includes(q) || (x.author || '').toLowerCase().includes(q)
        )
      : items;

    if (filtered.length === 0) {
      bankListEl.appendChild(
        uiEmptyState({
          iconSvg: Icons.message,
          title: c('subCommentBank'),
          description: c('libBankEmpty'),
        })
      );
      return;
    }

    for (const entry of filtered.slice(0, 80)) {
      const card = document.createElement('div');
      card.className = `info-card bank-entry-card${entry.pinned ? ' pinned' : ''}`;

      const txt = document.createElement('p');
      txt.className = 'bank-entry-txt';
      txt.dir = 'auto';
      txt.textContent = entry.text;

      const meta = document.createElement('div');
      meta.className = 'ui-card-head';

      const badges = document.createElement('div');
      badges.className = 'radar-chip-row';
      if (entry.likeCount > 0) {
        badges.appendChild(uiBadge(`♥ ${formatCompactNum(entry.likeCount, lang)}`, 'neutral'));
      }
      if (entry.source === 'manual') {
        badges.appendChild(uiBadge(c('libBankManualTag'), 'success'));
      }
      if (entry.author) {
        const authSpan = document.createElement('span');
        authSpan.className = 'row-sub';
        authSpan.textContent = `@${entry.author}`;
        badges.appendChild(authSpan);
      }

      const acts = document.createElement('div');
      acts.className = 'ui-card-actions';

      const pinBtn = uiIconButton({
        iconSvg: entry.pinned ? Icons.starFilled : Icons.star,
        label: c('libBankPinAria'),
        active: entry.pinned,
        onClick: () => void CommentBank.togglePin(entry.id),
      });

      const copyBtn = uiIconButton({
        iconSvg: Icons.copy,
        label: c('radarCopyAria'),
        onClick: () => {
          navigator.clipboard?.writeText(entry.text).then(() => {
            toast.showKey('radarCopied', 'success');
          });
        },
      });

      const delBtn = uiIconButton({
        iconSvg: Icons.trash,
        label: c('radarDeleteAria'),
        onClick: () => void CommentBank.deleteComment(entry.id),
      });

      acts.append(pinBtn, copyBtn, delBtn);
      meta.append(badges, acts);
      card.append(txt, meta);
      bankListEl.appendChild(card);
    }
  };

  const renderBankPane = () => {
    bankPane.replaceChildren();
    const lang = getLang();
    const isAr = lang === 'ar';
    const counts = CommentBank.getCounts();
    const niches = CommentBank.getNiches();

    if (!niches.some((n) => n.id === bankNicheId)) {
      bankNicheId = 'comedy';
    }

    // Search + Export/Import JSON
    const topRow = document.createElement('div');
    topRow.className = 'lib-top-bar';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'search-bar lib-search-grow';
    const searchIcon = document.createElement('span');
    searchIcon.className = 'ui-btn-icon';
    searchIcon.innerHTML = Icons.search;
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'search-bar-input';
    searchInput.dir = 'auto';
    searchInput.placeholder = c('libBankSearch');
    searchInput.value = bankQuery;
    searchInput.addEventListener('input', () => {
      bankQuery = searchInput.value;
      paintBankList();
    });
    searchWrap.append(searchIcon, searchInput);

    const expBtn = uiButton({
      label: c('libBankExport'),
      iconSvg: Icons.download,
      variant: 'secondary',
      size: 'sm',
      onClick: exportBankJson,
    });

    const impInput = document.createElement('input');
    impInput.type = 'file';
    impInput.accept = 'application/json,.json';
    impInput.hidden = true;
    impInput.addEventListener('change', async () => {
      const f = impInput.files?.[0];
      impInput.value = '';
      if (!f) return;
      try {
        await CommentBank.importJson(await f.text());
        toast.showKey('libBankImported', 'success');
      } catch {
        toast.showKey('importBad', 'error');
      }
    });

    const impBtn = uiButton({
      label: c('libBankImport'),
      iconSvg: Icons.upload,
      variant: 'ghost',
      size: 'sm',
      onClick: () => impInput.click(),
    });

    topRow.append(searchWrap, expBtn, impBtn, impInput);
    bankPane.appendChild(topRow);

    // Niche pills + "+ New niche"
    const nicheRow = document.createElement('div');
    nicheRow.className = 'radar-chip-row';
    for (const n of niches) {
      const cnt = counts[n.id] || 0;
      const lbl = `${n.emoji} ${isAr ? n.labelAr : n.labelEn}${cnt ? ` (${formatNum(cnt, lang)})` : ''}`;
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `topic-chip${bankNicheId === n.id ? ' selected' : ''}`;
      pill.textContent = lbl;
      pill.addEventListener('click', () => {
        bankNicheId = n.id;
        renderBankPane();
      });
      nicheRow.appendChild(pill);
    }

    const newNicheBtn = document.createElement('button');
    newNicheBtn.type = 'button';
    newNicheBtn.className = `topic-chip${showNewNicheForm ? ' selected' : ''}`;
    newNicheBtn.textContent = c('libBankNewNiche');
    newNicheBtn.addEventListener('click', () => {
      showNewNicheForm = !showNewNicheForm;
      renderBankPane();
    });
    nicheRow.appendChild(newNicheBtn);
    bankPane.appendChild(nicheRow);

    // Optional New Niche Form
    if (showNewNicheForm) {
      const formCard = document.createElement('div');
      formCard.className = 'info-card';
      const nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.className = 'input-ctrl';
      nameIn.dir = 'auto';
      nameIn.placeholder = c('libBankNicheNamePh');

      const kwIn = document.createElement('input');
      kwIn.type = 'text';
      kwIn.className = 'input-ctrl';
      kwIn.dir = 'auto';
      kwIn.placeholder = c('libBankNicheKwPh');

      const createBtn = uiButton({
        label: c('libBankCreateNiche'),
        variant: 'primary',
        size: 'sm',
        onClick: async () => {
          const name = nameIn.value.trim();
          if (!name) return;
          const created = await CommentBank.createCustomNiche(name, name, kwIn.value);
          bankNicheId = created.id;
          showNewNicheForm = false;
          renderBankPane();
        },
      });
      formCard.append(nameIn, kwIn, createBtn);
      bankPane.appendChild(formCard);
    }

    // Add Manual Golden Comment Row (Enter submits)
    const addRow = document.createElement('div');
    addRow.className = 'key-row';
    const addInput = document.createElement('input');
    addInput.type = 'text';
    addInput.className = 'input-ctrl';
    addInput.dir = 'auto';
    addInput.placeholder = c('libBankAddPh');

    const submitManual = async () => {
      const val = addInput.value.trim();
      if (!val) return;
      await CommentBank.addManualComment(bankNicheId, val);
      addInput.value = '';
    };

    const addBtn = uiButton({
      label: c('libBankAddBtn'),
      variant: 'primary',
      size: 'sm',
      onClick: () => void submitManual(),
    });

    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void submitManual();
      }
    });
    addRow.append(addInput, addBtn);
    bankPane.appendChild(addRow);

    // Active Niche Header + Delete custom niche / Clear niche
    const curNiche = CommentBank.getNiche(bankNicheId);
    const items = CommentBank.getByNiche(bankNicheId);
    const secHead = document.createElement('div');
    secHead.className = 'ui-section-header';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'field-label';
    titleSpan.textContent = `${curNiche.emoji} ${isAr ? curNiche.labelAr : curNiche.labelEn} (${formatNum(items.length, lang)})`;
    secHead.appendChild(titleSpan);

    const headActs = document.createElement('div');
    headActs.className = 'ui-section-actions';
    if (curNiche.custom) {
      const delNicheBtn = uiIconButton({
        iconSvg: Icons.trash,
        label: c('libBankDeleteNicheAria'),
        onClick: async () => {
          await CommentBank.deleteCustomNiche(curNiche.id);
          bankNicheId = 'comedy';
          renderBankPane();
        },
      });
      headActs.appendChild(delNicheBtn);
    }
    if (items.length > 0) {
      const clrBtn = uiButton({
        label: c('libBankClearNiche'),
        variant: 'ghost',
        size: 'sm',
        onClick: () => void CommentBank.clearNiche(bankNicheId),
      });
      headActs.appendChild(clrBtn);
    }
    secHead.appendChild(headActs);
    bankPane.appendChild(secHead);

    const listEl = document.createElement('div');
    listEl.className = 'radar-list-stack';
    bankListEl = listEl;
    bankPane.appendChild(listEl);
    paintBankList();
  };

  // ── 3. History & Safety Quotas Pane ───────────────────────────────────────
  const renderHistoryPane = () => {
    historyPane.replaceChildren();
    const lang = getLang();
    const cfg = SettingsManager.get().radar;
    const quota = RadarVault.quotaStats(cfg);

    const qCard = document.createElement('div');
    qCard.className = 'info-card';
    const qTitle = document.createElement('span');
    qTitle.className = 'field-label';
    qTitle.textContent = c('libQuotaTitle');
    qCard.appendChild(qTitle);

    const qChips = document.createElement('div');
    qChips.className = 'radar-chip-row';
    qChips.append(
      uiBadge(
        `${c('libQuotaHour')}: ${formatNum(quota.hourUsed, lang)}/${formatNum(quota.hourMax, lang)}`,
        'neutral'
      ),
      uiBadge(
        `${c('libQuotaDay')}: ${formatNum(quota.dayUsed, lang)}/${formatNum(quota.dayMax, lang)}`,
        'neutral'
      ),
      uiBadge(
        `${c('libQuotaCooldown')}: ${formatNum(quota.cooldownLeftSec, lang)}${c('unitSecShort')}`,
        quota.cooldownLeftSec > 0 ? 'warning' : 'neutral'
      )
    );
    qCard.appendChild(qChips);

    if (quota.circuitBrokenUntil > 0) {
      qCard.appendChild(uiBanner({ text: c('libCircuitTripped'), tone: 'error' }));
    }
    historyPane.appendChild(qCard);

    // Recently Scanned Posts (<= 40)
    const reports = RadarVault.getReports();
    const scanHead = document.createElement('div');
    scanHead.className = 'ui-section-header';
    const scanTitle = document.createElement('span');
    scanTitle.className = 'field-label';
    scanTitle.textContent = `${c('libRecentScans')} (${formatNum(reports.length, lang)})`;
    scanHead.appendChild(scanTitle);

    if (reports.length > 0) {
      const clrBtn = uiButton({
        label: c('libClearBtn'),
        variant: 'ghost',
        size: 'sm',
        onClick: () => void RadarVault.clearHistory(),
      });
      scanHead.appendChild(clrBtn);
    }
    historyPane.appendChild(scanHead);

    if (reports.length === 0) {
      historyPane.appendChild(
        uiEmptyState({
          iconSvg: Icons.clock,
          title: c('subHistory'),
          description: c('libEmptyHistory'),
        })
      );
    } else {
      const list = document.createElement('div');
      list.className = 'radar-list-stack';
      for (const rep of reports.slice(0, 40)) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'row ui-list-row interactive hist-report-row';
        row.addEventListener('click', () => onOpenReport(rep.key));

        const textCol = document.createElement('div');
        textCol.className = 'row-text';
        const authorB = document.createElement('span');
        authorB.className = 'row-title';
        authorB.textContent = `@${rep.ownerUsername}`;
        const subTxt = document.createElement('span');
        subTxt.className = 'row-sub';
        subTxt.dir = 'auto';
        subTxt.textContent = rep.headline;
        textCol.append(authorB, subTxt);

        const scoreBadge = uiBadge(
          `${formatNum(rep.viral.viralScore, lang)}/${formatNum(100, lang)}`,
          rep.viral.viralScore >= 75 ? 'success' : 'neutral'
        );
        row.append(textCol, scoreBadge);
        list.appendChild(row);
      }
      historyPane.appendChild(list);
    }

    // Posted Comments Log (<= 30)
    const comments = RadarVault.getComments();
    if (comments.length > 0) {
      const cmHead = document.createElement('div');
      cmHead.className = 'ui-section-header';
      const cmTitle = document.createElement('span');
      cmTitle.className = 'field-label';
      cmTitle.textContent = `${c('libRecentComments')} (${formatNum(comments.length, lang)})`;
      cmHead.appendChild(cmTitle);
      historyPane.appendChild(cmHead);

      const cmList = document.createElement('div');
      cmList.className = 'radar-list-stack';
      for (const cm of comments.slice(0, 30)) {
        const item = document.createElement('div');
        item.className = 'info-card';

        const top = document.createElement('div');
        top.className = 'ui-card-head';
        const a = document.createElement('a');
        a.className = 'inline-link radar-author-link';
        a.href = safeHref(cm.postUrl) || `https://www.instagram.com/${encodeURIComponent(cm.ownerUsername)}/`;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `@${cm.ownerUsername}`;

        const trail = document.createElement('div');
        trail.className = 'radar-chip-row';
        trail.append(
          uiBadge(
            cm.mode === 'auto' ? c('libModeTagAuto') : c('libModeTagManual'),
            cm.mode === 'auto' ? 'accent' : 'neutral'
          )
        );
        const ts = document.createElement('span');
        ts.className = 'row-sub';
        ts.textContent = formatClockTime(cm.at, lang);
        trail.appendChild(ts);

        top.append(a, trail);

        const body = document.createElement('p');
        body.className = 'info-sub';
        body.dir = 'auto';
        body.textContent = cm.text;

        item.append(top, body);
        cmList.appendChild(item);
      }
      historyPane.appendChild(cmList);
    }
  };

  RadarVault.onChange(() => {
    paintToolsList();
    renderHistoryPane();
  });

  CommentBank.onChange(() => {
    renderBankPane();
  });

  renderToolsPane();
  renderBankPane();
  renderHistoryPane();

  return {
    applyLocale() {
      renderToolsPane();
      renderBankPane();
      renderHistoryPane();
    },
    syncFromSettings() {
      renderHistoryPane();
    },
    exportToolsCsv,
    exportBankJson,
  };
}
