import { ActiveTabSnapshot, ActiveTabTracker } from './active-tab';
import {
  BRIDGE_PORT_NAME,
  BridgeContextPayload,
  BridgeEventMap,
  BridgeEventTopic,
  BridgeMethod,
  BridgePageToPanelMessage,
} from './bridge-types';

export type BridgeConnectionState = 'unsupported' | 'connecting' | 'connected' | 'needs_reload';

interface PendingCall {
  resolve: (val: any) => void;
  reject: (err: Error) => void;
  timer: number;
}

/**
 * Side-panel client for the active-tab long-lived port (`socialmod-panel`).
 * Automatically disconnects and re-targets whenever the active tab changes,
 * surfaces a `needs_reload` state when a supported tab has no content script,
 * and re-applies `diagnostics.subscribe` across tab switches.
 */
export class PanelBridge {
  private tabTracker: ActiveTabTracker;
  private port: chrome.runtime.Port | null = null;
  private connectedTabId: number | undefined;
  private state: BridgeConnectionState = 'unsupported';
  private receivedHandshake = false;
  private nextCallId = 1;
  private pendingCalls = new Map<number, PendingCall>();
  private diagConsumers = new Set<string>();
  private wantDiagnostics = false;

  private latestEvents: Partial<BridgeEventMap> = {};
  private topicListeners = new Map<BridgeEventTopic, Set<(payload: any) => void>>();
  private stateListeners = new Set<(state: BridgeConnectionState) => void>();

  constructor(tabTracker: ActiveTabTracker) {
    this.tabTracker = tabTracker;
  }

  public init(): void {
    this.connectToSnapshot(this.tabTracker.get());
    this.tabTracker.onChange((snap) => {
      this.connectToSnapshot(snap);
    });
  }

  public getState(): BridgeConnectionState {
    return this.state;
  }

  public getContext(): BridgeContextPayload | undefined {
    return this.latestEvents.context;
  }

  public getLatest<T extends BridgeEventTopic>(topic: T): BridgeEventMap[T] | undefined {
    return this.latestEvents[topic] as BridgeEventMap[T] | undefined;
  }

  public onStateChange(cb: (state: BridgeConnectionState) => void): () => void {
    this.stateListeners.add(cb);
    return () => {
      this.stateListeners.delete(cb);
    };
  }

  public onEvent<T extends BridgeEventTopic>(
    topic: T,
    cb: (payload: BridgeEventMap[T]) => void
  ): () => void {
    let set = this.topicListeners.get(topic);
    if (!set) {
      set = new Set();
      this.topicListeners.set(topic, set);
    }
    set.add(cb);
    if (topic in this.latestEvents && this.latestEvents[topic] !== undefined) {
      cb(this.latestEvents[topic] as BridgeEventMap[T]);
    }
    return () => {
      set?.delete(cb);
    };
  }

  public setDiagnosticsSubscribed(on: boolean, consumer = 'settings'): void {
    if (on) this.diagConsumers.add(consumer);
    else this.diagConsumers.delete(consumer);
    const shouldSub = this.diagConsumers.size > 0;
    if (this.wantDiagnostics === shouldSub) return;
    this.wantDiagnostics = shouldSub;
    if (this.port && this.state === 'connected') {
      void this.call('diagnostics.subscribe', shouldSub).catch(() => {});
    }
  }

  public reloadActiveTab(): void {
    const tabId = this.tabTracker.get().tabId;
    if (tabId !== undefined) {
      this.setState('connecting');
      chrome.tabs.reload(tabId);
    }
  }

  public call<R = any>(method: BridgeMethod, ...args: unknown[]): Promise<R> {
    if (!this.port) {
      return Promise.reject(
        new Error(
          this.state === 'needs_reload'
            ? 'The extension is not loaded on this page. Reload it (F5) and try again'
            : 'Open Instagram or a supported site first.'
        )
      );
    }

    const id = this.nextCallId++;
    return new Promise<R>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (this.pendingCalls.delete(id)) {
          reject(new Error('timeout'));
        }
      }, 90_000);

      this.pendingCalls.set(id, { resolve, reject, timer });
      try {
        this.port!.postMessage({ kind: 'call', id, method, args });
      } catch (err: any) {
        window.clearTimeout(timer);
        this.pendingCalls.delete(id);
        reject(new Error(err?.message || String(err)));
      }
    });
  }

  private connectToSnapshot(snap: ActiveTabSnapshot): void {
    if (!snap.context.supported || snap.tabId === undefined) {
      this.disconnectPort();
      this.latestEvents = {};
      this.setState('unsupported');
      return;
    }

    // Already connected to this exact tab and healthy
    if (this.port && this.connectedTabId === snap.tabId && this.state === 'connected') {
      return;
    }

    this.disconnectPort();
    this.latestEvents = {};
    this.connectedTabId = snap.tabId;
    this.receivedHandshake = false;
    this.setState('connecting');

    let nextPort: chrome.runtime.Port;
    try {
      nextPort = chrome.tabs.connect(snap.tabId, { name: BRIDGE_PORT_NAME });
    } catch {
      this.setState('needs_reload');
      return;
    }

    this.port = nextPort;

    nextPort.onMessage.addListener((msg: BridgePageToPanelMessage) => {
      if (this.port !== nextPort || !msg) return;

      if (msg.kind === 'event') {
        if (!this.receivedHandshake) {
          this.receivedHandshake = true;
          this.setState('connected');
          if (this.wantDiagnostics) {
            void this.call('diagnostics.subscribe', true).catch(() => {});
          }
        }
        (this.latestEvents as any)[msg.topic] = msg.payload;
        const listeners = this.topicListeners.get(msg.topic);
        if (listeners) {
          for (const cb of listeners) {
            try {
              cb(msg.payload);
            } catch {
              // Ignore listener error
            }
          }
        }
      } else if (msg.kind === 'result') {
        const pending = this.pendingCalls.get(msg.id);
        if (!pending) return;
        window.clearTimeout(pending.timer);
        this.pendingCalls.delete(msg.id);
        if (msg.ok) pending.resolve(msg.value);
        else pending.reject(new Error(msg.error || 'Bridge call failed'));
      }
    });

    nextPort.onDisconnect.addListener(() => {
      void chrome.runtime?.lastError;
      if (this.port !== nextPort) return;
      this.port = null;
      this.rejectAllPending('Tab disconnected');
      if (!this.receivedHandshake && this.tabTracker.get().context.supported) {
        this.setState('needs_reload');
      } else if (!this.tabTracker.get().context.supported) {
        this.setState('unsupported');
      } else {
        // Page navigated / reloaded: wait for tabs.onUpdated to reconnect
        this.setState('connecting');
      }
    });
  }

  private disconnectPort(): void {
    if (this.port) {
      try {
        this.port.disconnect();
      } catch {
        // Ignore
      }
      this.port = null;
    }
    this.connectedTabId = undefined;
    this.rejectAllPending('Tab switched');
  }

  private rejectAllPending(reason: string): void {
    for (const [, p] of this.pendingCalls) {
      window.clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pendingCalls.clear();
  }

  private setState(next: BridgeConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    for (const cb of this.stateListeners) {
      try {
        cb(next);
      } catch {
        // Ignore
      }
    }
  }
}
