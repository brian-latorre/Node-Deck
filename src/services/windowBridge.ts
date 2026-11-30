export interface PyWebViewApi {
  minimize?: () => Promise<void> | void;
  hide_to_tray?: () => Promise<void> | void;
  toggle_maximize?: () => Promise<boolean> | boolean | void;
  close?: () => Promise<void> | void;
  redock_top_vertical?: () => Promise<unknown> | unknown;
  start_native_drag?: () => Promise<boolean> | boolean | void;
}

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebViewApi;
    };
  }
}

export type WindowAction =
  | 'minimize'
  | 'hideToTray'
  | 'toggleMaximize'
  | 'close'
  | 'redockTopVertical';

export interface WindowBridgeResult {
  native: boolean;
  action: WindowAction;
  message: string;
  silent?: boolean;
}

export function isPyWebViewAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.pywebview?.api);
}

/**
 * Triggers native Windows Win32 HTCAPTION drag (ReleaseCapture + WM_NCLBUTTONDOWN)
 * so Aero Snap, edge docking, and Windows 11 Snap Layouts work identically to VS Code.
 */
export function startNativeDrag(): void {
  if (typeof window === 'undefined') return;
  const api = window.pywebview?.api;
  if (api?.start_native_drag) {
    try {
      void api.start_native_drag();
    } catch {
      // Ignore bridge errors outside native desktop shell
    }
  }
}

export async function invokeWindowAction(
  action: WindowAction
): Promise<WindowBridgeResult> {
  const api = typeof window !== 'undefined' ? window.pywebview?.api : undefined;

  if (api) {
    try {
      if (action === 'minimize' && api.minimize) {
        await api.minimize();
        return { native: true, action, message: '', silent: true };
      }
      if (action === 'hideToTray' && api.hide_to_tray) {
        await api.hide_to_tray();
        return { native: true, action, message: 'Oculto en la bandeja.', silent: true };
      }
      if (action === 'toggleMaximize' && api.toggle_maximize) {
        await api.toggle_maximize();
        return { native: true, action, message: '', silent: true };
      }
      if (action === 'redockTopVertical' && api.redock_top_vertical) {
        await api.redock_top_vertical();
        return {
          native: true,
          action,
          message: 'Ventana reanclada.',
        };
      }
      if (action === 'close' && api.close) {
        await api.close();
        return { native: true, action, message: '', silent: true };
      }
    } catch {
      return {
        native: false,
        action,
        message: 'Puente pywebview no respondió.',
      };
    }
  }

  const previewMessages: Record<WindowAction, { message: string; silent?: boolean }> = {
    minimize: { message: '', silent: true },
    hideToTray: { message: 'Vista previa: oculto en bandeja.' },
    toggleMaximize: { message: '', silent: true },
    redockTopVertical: { message: 'Reanclaje solo en escritorio nativo.' },
    close: { message: 'Cierre bloqueado fuera de WebView2.' },
  };

  return {
    native: false,
    action,
    message: previewMessages[action].message,
    silent: previewMessages[action].silent,
  };
}
