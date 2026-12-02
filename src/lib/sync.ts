import {
  ActivePopup,
  ChatConnectionConfig,
  ChatConnectionStatus,
  ChatMessage,
  DesignStyleId,
  KeywordRule,
  OverlaySettings,
} from '../types/overlay';

export interface BackendStateSnapshot {
  settings: OverlaySettings;
  rules: KeywordRule[];
  chat: ChatConnectionConfig;
  status: ChatConnectionStatus;
  statusDetail: string;
  viewerCount: number;
  messages: ChatMessage[];
  signKeyConfigured: boolean;
  connectedOverlays: number;
  configPath: string;
}

export type ServerEvent =
  | ({ type: 'state:init' } & BackendStateSnapshot)
  | {
      type: 'config:updated';
      settings: OverlaySettings;
      rules: KeywordRule[];
      chat: ChatConnectionConfig;
    }
  | {
      type: 'chat:status';
      status: ChatConnectionStatus;
      statusDetail: string;
      viewerCount?: number;
    }
  | {
      type: 'chat:message';
      message: ChatMessage;
    }
  | {
      type: 'popup:trigger';
      popup: ActivePopup;
      ruleId?: string;
      hitCount?: number;
    }
  | {
      type: 'popup:clear';
    };

export function connectOverlaySocket(
  onEvent: (event: ServerEvent) => void,
  onSocketState?: (connected: boolean) => void
): { close: () => void } {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryDelay = 800;
  let reconnectTimer: number | null = null;

  const open = () => {
    if (closed) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/overlay`;

    try {
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        retryDelay = 800;
        onSocketState?.(true);
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as ServerEvent;
          if (parsed && typeof parsed === 'object' && 'type' in parsed) {
            onEvent(parsed);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        onSocketState?.(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(open, retryDelay);
          retryDelay = Math.min(5000, Math.round(retryDelay * 1.5));
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    } catch {
      onSocketState?.(false);
      if (!closed) {
        reconnectTimer = window.setTimeout(open, retryDelay);
      }
    }
  };

  open();

  return {
    close: () => {
      closed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      ws?.close();
    },
  };
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

export const backendApi = {
  getState: () => apiJson<BackendStateSnapshot>('/api/state'),
  getRawConfig: async (): Promise<string> => {
    const res = await fetch('/api/config/raw');
    return res.text();
  },
  updateSettings: (patch: Partial<OverlaySettings>) =>
    apiJson<{ settings: OverlaySettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  replaceRules: (rules: KeywordRule[]) =>
    apiJson<{ rules: KeywordRule[] }>('/api/rules', {
      method: 'PUT',
      body: JSON.stringify({ rules }),
    }),
  addRule: (rule: KeywordRule) =>
    apiJson<{ rule: KeywordRule }>('/api/rules', {
      method: 'POST',
      body: JSON.stringify(rule),
    }),
  updateRule: (id: string, rule: Partial<KeywordRule>) =>
    apiJson<{ rule: KeywordRule }>(`/api/rules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(rule),
    }),
  deleteRule: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  connectChat: (config: Partial<ChatConnectionConfig>) =>
    apiJson<{ ok: boolean; state: BackendStateSnapshot }>('/api/chat/connect', {
      method: 'POST',
      body: JSON.stringify(config),
    }),
  disconnectChat: () =>
    apiJson<{ ok: boolean }>('/api/chat/disconnect', {
      method: 'POST',
    }),
  injectChatMessage: (username: string, text: string, source: 'test' | 'gift' = 'test') =>
    apiJson<{ message: ChatMessage; popup: ActivePopup | null }>('/api/chat/inject', {
      method: 'POST',
      body: JSON.stringify({ username, text, source }),
    }),
  triggerTestPopup: (payload: {
    ruleId?: string;
    styleOverride?: DesignStyleId;
    text?: string;
    username?: string;
  }) =>
    apiJson<{ popup: ActivePopup }>('/api/overlay/trigger', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  clearOverlay: () =>
    apiJson<{ ok: boolean }>('/api/overlay/clear', {
      method: 'POST',
    }),
};

export function buildObsOverlayUrl(): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('mode', 'overlay');
  return url.toString();
}

export function isOverlayModeFromUrl(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('mode') === 'overlay';
}
