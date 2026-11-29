export interface PyWebViewApi {
  minimize?: () => Promise<void> | void;
  hide_to_tray?: () => Promise<void> | void;
  toggle_maximize?: () => Promise<boolean> | boolean | void;
  close?: () => Promise<void> | void;
  redock_top_vertical?: () => Promise<unknown> | unknown;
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
}

export function isPyWebViewAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.pywebview?.api);
}

export async function invokeWindowAction(
  action: WindowAction
): Promise<WindowBridgeResult> {
  const api = typeof window !== 'undefined' ? window.pywebview?.api : undefined;

  if (api) {
    try {
      if (action === 'minimize' && api.minimize) {
        await api.minimize();
        return { native: true, action, message: 'Ventana minimizada.' };
      }
      if (action === 'hideToTray' && api.hide_to_tray) {
        await api.hide_to_tray();
        return { native: true, action, message: 'Oculto en la bandeja del sistema.' };
      }
      if (action === 'toggleMaximize' && api.toggle_maximize) {
        await api.toggle_maximize();
        return { native: true, action, message: 'Tamaño de ventana actualizado.' };
      }
      if (action === 'redockTopVertical' && api.redock_top_vertical) {
        await api.redock_top_vertical();
        return {
          native: true,
          action,
          message: 'Ventana reanclada en monitor vertical.',
        };
      }
      if (action === 'close' && api.close) {
        await api.close();
        return { native: true, action, message: 'Oculto en bandeja del sistema.' };
      }
    } catch {
      return {
        native: false,
        action,
        message: 'Puente pywebview no respondió. Acción simulada en vista previa.',
      };
    }
  }

  const previewMessages: Record<WindowAction, string> = {
    minimize: 'Vista previa: minimizado simulado (pywebview no detectado).',
    hideToTray: 'Vista previa: oculto en bandeja simulado (pywebview no detectado).',
    toggleMaximize: 'Vista previa: maximizado alternado.',
    redockTopVertical:
      'Vista previa: reanclaje disponible solo en escritorio nativo.',
    close: 'Vista previa: cierre bloqueado fuera de WebView2.',
  };

  return {
    native: false,
    action,
    message: previewMessages[action],
  };
}
