import { renderLedger } from './ledger.js';
import { renderDossier } from './dossier.js';
import { renderEconomyDashboard, renderEconomyDossier } from './economy.js';
import { effectiveSelected } from '../dom.js';

export function createPanels({ ledger, dossier, change, hover, open, step, select, onRender, onHighlight }) {
  const api = { change, hover, open, step, select };
  let selected, hovered;
  const row = id => id == null ? null : ledger.querySelector(`[data-row-id="${id}"]`);
  const reveal = id => row(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const isEconomy = store => store.route.view === 'economy';
  const renderLedgerView = store => isEconomy(store) ? renderEconomyDashboard(store, api) : renderLedger(store, api);
  const renderDossierView = store => isEconomy(store) ? renderEconomyDossier(store, api) : renderDossier(store, api);

  function render(store) {
    const active = document.activeElement;
    const key = ledger.contains(active) && active.dataset.fk;
    const caret = key && active.type === 'search' && [active.selectionStart, active.selectionEnd, active.selectionDirection];
    const is2d = store.mode === '2d';
    selected = effectiveSelected(store);
    hovered = store.hover;
    ledger.classList.toggle('is-2d', is2d);
    dossier.classList.toggle('is-2d', is2d);
    ledger.replaceChildren(renderLedgerView(store));
    dossier.replaceChildren(renderDossierView(store));
    if (key) {
      const replacement = ledger.querySelector(`[data-fk="${key}"]`);
      replacement?.focus({ preventScroll: true });
      if (caret) replacement?.setSelectionRange(...caret);
    } else if (!is2d) reveal(selected);
    onRender?.(store);
  }

  function highlight(store) {
    if (hovered !== store.hover) {
      row(hovered)?.classList.remove('is-hover');
      hovered = store.hover;
      row(hovered)?.classList.add('is-hover');
    }
    const next = effectiveSelected(store);
    if (next === selected) {
      onHighlight?.(store);
      return;
    }
    const oldRow = row(selected);
    oldRow?.classList.remove('is-selected');
    oldRow?.removeAttribute('aria-current');
    selected = next;
    const current = row(selected);
    current?.classList.add('is-selected');
    current?.setAttribute('aria-current', 'true');
    dossier.replaceChildren(renderDossierView(store));
    // The 2D view scrolls as one page; keep its heading in view.
    if (store.mode === '3d') {
      const previous = ledger.querySelector('button.row[tabindex="0"]');
      if (previous) previous.tabIndex = -1;
      const stop = current ?? ledger.querySelector('button.row');
      if (stop) stop.tabIndex = 0;
      reveal(selected);
    }
    onHighlight?.(store);
  }
  return { render, highlight };
}
