import { SettingsManager } from '../../core/settings';
import type { Language } from '../../types';
import { Icons } from '../../ui/icons';
import type { ActiveTabTracker } from '../active-tab';
import type { PanelBridge } from '../bridge-panel';
import { CopyKey, UI_COPY } from '../copy';
import type { FlashController } from '../flash';
import { uiButton } from '../ui/components';

export interface CreateViewDeps {
  container: HTMLElement;
  getLang: () => Language;
  bridge: PanelBridge;
  tabTracker: ActiveTabTracker;
  flash: FlashController;
}

export interface CreateViewController {
  applyLocale(): void;
  openStory(): Promise<void>;
  openStudio(mode: 'post' | 'reel' | 'viewers'): Promise<void>;
}

export function initCreateView(deps: CreateViewDeps): CreateViewController {
  const { container, getLang, bridge, tabTracker, flash } = deps;
  const c = (k: CopyKey): string => UI_COPY[getLang()][k];

  let feedbackEl = document.createElement('div');

  const checkInstagramReady = (): boolean => {
    const snap = tabTracker.get();
    const ctx = bridge.getContext();
    const isIg = ctx ? ctx.isInstagram : snap.context.isInstagram;
    if (!isIg || snap.tabId === undefined) {
      flash.showKey(feedbackEl, 'storyNotIg', 'error', 4000);
      return false;
    }
    return true;
  };

  const openStory = async () => {
    if (!SettingsManager.get().storyUploader) {
      flash.showKey(feedbackEl, 'storyDisabled', 'warn', 4000);
      return;
    }
    if (!checkInstagramReady()) return;

    try {
      if (bridge.getState() === 'connected') {
        await bridge.call('composer.open');
        flash.showKey(feedbackEl, 'storyOpened', 'ok', 2800);
        return;
      }
      const tabId = tabTracker.get().tabId!;
      const res = await chrome.tabs.sendMessage(tabId, { action: 'OPEN_STORY_COMPOSER' });
      if (res?.ok) {
        flash.showKey(feedbackEl, 'storyOpened', 'ok', 2800);
      } else {
        flash.showKey(feedbackEl, 'storyNotIg', 'error', 4000);
      }
    } catch {
      flash.showKey(feedbackEl, 'storyNoAnswer', 'error', 5000);
    }
  };

  const openStudio = async (mode: 'post' | 'reel' | 'viewers') => {
    if (!checkInstagramReady()) return;
    try {
      if (bridge.getState() === 'connected') {
        await bridge.call('studio.open', mode);
        flash.showKey(feedbackEl, 'createStudioOpened', 'ok', 2800);
        return;
      }
      const tabId = tabTracker.get().tabId!;
      const res = await chrome.tabs.sendMessage(tabId, { action: 'OPEN_STUDIO', mode });
      if (res?.ok) {
        flash.showKey(feedbackEl, 'createStudioOpened', 'ok', 2800);
      } else {
        flash.showKey(feedbackEl, 'storyNotIg', 'error', 4000);
      }
    } catch (err: any) {
      if (err?.message) {
        flash.showError(feedbackEl, err.message, 'error', 5000);
      } else {
        flash.showKey(feedbackEl, 'storyNoAnswer', 'error', 5000);
      }
    }
  };

  const render = () => {
    container.replaceChildren();

    const headerCard = document.createElement('div');
    headerCard.className = 'info-card';
    const hTitle = document.createElement('div');
    hTitle.className = 'info-title';
    hTitle.textContent = c('viewCreateTitle');
    const hDesc = document.createElement('p');
    hDesc.className = 'info-sub';
    hDesc.textContent = c('viewCreateDesc');
    headerCard.append(hTitle, hDesc);
    container.appendChild(headerCard);

    const grid = document.createElement('div');
    grid.className = 'create-launcher-grid';

    const items: Array<{
      icon: string;
      titleKey: CopyKey;
      subKey: CopyKey;
      run: () => void;
    }> = [
      {
        icon: Icons.storyRing,
        titleKey: 'createStoryTitle',
        subKey: 'createStorySub',
        run: () => void openStory(),
      },
      {
        icon: Icons.grid,
        titleKey: 'createPostTitle',
        subKey: 'createPostSub',
        run: () => void openStudio('post'),
      },
      {
        icon: Icons.film,
        titleKey: 'createReelTitle',
        subKey: 'createReelSub',
        run: () => void openStudio('reel'),
      },
      {
        icon: Icons.users,
        titleKey: 'createViewersTitle',
        subKey: 'createViewersSub',
        run: () => void openStudio('viewers'),
      },
    ];

    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'info-card create-launcher-card';

      const mainRow = document.createElement('div');
      mainRow.className = 'ui-list-main';

      const iconBox = document.createElement('div');
      iconBox.className = 'create-launcher-icon';
      iconBox.innerHTML = item.icon;

      const copyCol = document.createElement('div');
      copyCol.className = 'row-text';
      const t = document.createElement('span');
      t.className = 'info-title';
      t.textContent = c(item.titleKey);
      const s = document.createElement('span');
      s.className = 'info-sub';
      s.textContent = c(item.subKey);
      copyCol.append(t, s);

      mainRow.append(iconBox, copyCol);

      const openBtn = uiButton({
        label: c('createOpenBtn'),
        variant: 'secondary',
        size: 'sm',
        onClick: item.run,
      });

      card.append(mainRow, openBtn);
      grid.appendChild(card);
    }

    container.appendChild(grid);

    feedbackEl = document.createElement('div');
    feedbackEl.className = 'feedback';
    feedbackEl.setAttribute('role', 'status');
    container.appendChild(feedbackEl);
  };

  render();

  return {
    applyLocale() {
      render();
    },
    openStory,
    openStudio,
  };
}
