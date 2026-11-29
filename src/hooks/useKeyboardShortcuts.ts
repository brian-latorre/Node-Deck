import { useEffect } from 'react';
import type { NavTabId } from '../types/nodedeck';

interface KeyboardShortcutsOptions {
  onSelectTab: (tab: NavTabId) => void;
  onFocusIdeasCapture: () => void;
  onEscape?: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

const TAB_BY_DIGIT: Record<string, NavTabId> = {
  '1': 'control',
  '2': 'projects',
  '3': 'agents',
  '4': 'ideas',
};

export function useKeyboardShortcuts({
  onSelectTab,
  onFocusIdeasCapture,
  onEscape,
}: KeyboardShortcutsOptions): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onEscape?.();
        return;
      }

      const mod = event.ctrlKey || event.metaKey;
      if (!mod || event.altKey) return;

      const lowerKey = event.key.toLowerCase();

      // Ctrl+K jumps straight to Ideas & focuses capture input (even from non-empty views)
      if (lowerKey === 'k') {
        event.preventDefault();
        onSelectTab('ideas');
        onFocusIdeasCapture();
        return;
      }

      // Do not hijack Ctrl+1..4 when typing inside form inputs
      if (isEditableElement(event.target)) return;

      const targetTab = TAB_BY_DIGIT[event.key];
      if (targetTab) {
        event.preventDefault();
        onSelectTab(targetTab);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onSelectTab, onFocusIdeasCapture, onEscape]);
}
