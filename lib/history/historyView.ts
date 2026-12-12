import type { HistoryContext } from './historyAccess';

export type PopupView = 'analysis' | 'settings' | 'history';
export type HistoryView = Exclude<PopupView, 'analysis'>;

/** Settings stay accessible without history access; the history page does not. */
export function resolveHistoryView(
  view: PopupView,
  context: HistoryContext | undefined,
): HistoryView | undefined {
  if (view === 'settings') return 'settings';
  if (view === 'history' && context) return 'history';
  return undefined;
}
