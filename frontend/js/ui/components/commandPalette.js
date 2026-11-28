// js/ui/components/commandPalette.js
// Command Palette (Cmd+K / Ctrl+K) for quick navigation, layout presets,
// quick data logging, and app action shortcuts.

import { ThemeManager } from '../../core/themeManager.js';
import { Utils } from '../../core/utils.js';
import { WeeklyCheckinModal } from '../weeklyCheckinModal.js';
import { StrategyModal } from '../strategyModal.js';
import { parseQuickLogInput } from '../../core/quickLogParser.js';
import { ManualEntryService } from '../../core/manualEntryService.js';
import { DataService } from '../../core/dataService.js';
import { UnitFormatter } from '../../core/unitFormatter.js';
import { SettingsPanel } from '../settingsPanel.js';

export const CommandPalette = {
  _modalEl: null,
  _inputEl: null,
  _resultsEl: null,
  _isOpen: false,
  _selectedIndex: 0,
  _filteredItems: [],

  init() {
    this._createDOM();
    this._bindEvents();
  },

  _createDOM() {
    if (document.getElementById('command-palette-modal')) return;

    const modal = document.createElement('div');
    modal.id = 'command-palette-modal';
    modal.className = 'command-palette-backdrop';
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    modal.setAttribute('role', 'dialog');

    modal.innerHTML = `
      <div class="command-palette-container">
        <div class="command-palette-header">
          <svg class="command-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input type="text" id="command-palette-input" class="command-palette-input" placeholder="Quick log ('73.8 2150 #sodium') or search commands..." autocomplete="off" />
          <kbd class="command-kbd">ESC</kbd>
        </div>
        <div id="command-palette-results" class="command-palette-results"></div>
        <div class="command-palette-footer">
          <span><kbd>↑</kbd> <kbd>↓</kbd> navigate</span>
          <span><kbd>↵</kbd> select</span>
          <span><kbd>ESC</kbd> close</span>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // Also insert a quick trigger button into header controls
    const headerControls = document.querySelector('.header-controls');
    if (headerControls && !document.getElementById('cmd-k-btn')) {
      const btn = document.createElement('button');
      btn.id = 'cmd-k-btn';
      btn.className = 'icon-btn cmd-k-trigger';
      btn.title = 'Command Palette (Cmd+K)';
      btn.innerHTML = `<span style="font-family: var(--font-mono, monospace); font-size: 0.75rem; font-weight: 600; opacity: 0.8;">⌘K</span>`;
      btn.addEventListener('click', () => this.open());
      headerControls.insertBefore(btn, headerControls.firstChild);
    }

    this._modalEl = modal;
    this._inputEl = document.getElementById('command-palette-input');
    this._resultsEl = document.getElementById('command-palette-results');
  },

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.toggle();
      } else if (e.key === 'Escape' && this._isOpen) {
        this.close();
      }
    });

    this._modalEl.addEventListener('click', (e) => {
      if (e.target === this._modalEl) this.close();
    });

    this._inputEl.addEventListener('input', () => {
      this._selectedIndex = 0;
      this._renderResults();
    });

    this._inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this._filteredItems.length > 0) {
          this._selectedIndex = (this._selectedIndex + 1) % this._filteredItems.length;
          this._highlightSelected();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this._filteredItems.length > 0) {
          this._selectedIndex = (this._selectedIndex - 1 + this._filteredItems.length) % this._filteredItems.length;
          this._highlightSelected();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (this._filteredItems[this._selectedIndex]) {
          this._execute(this._filteredItems[this._selectedIndex]);
        }
      }
    });
  },

  toggle() {
    if (this._isOpen) this.close();
    else this.open();
  },

  open() {
    if (!this._modalEl) return;
    this._isOpen = true;
    this._modalEl.hidden = false;
    this._modalEl.setAttribute('aria-hidden', 'false');
    this._inputEl.value = '';
    this._selectedIndex = 0;
    this._renderResults();
    setTimeout(() => this._inputEl.focus(), 50);
  },

  close() {
    if (!this._modalEl) return;
    this._isOpen = false;
    this._modalEl.hidden = true;
    this._modalEl.setAttribute('aria-hidden', 'true');
  },

  _getAllCommands() {
    const commands = [
      // Quick Actions
      { id: 'act-strategy', category: 'Action', title: 'Diet Strategy & Phase Setup (Cut / Bulk / Maintenance)', icon: 'SET', action: () => StrategyModal.open() },
      { id: 'act-checkin', category: 'Action', title: 'Weekly Coach Check-In (Macro & Calorie Target Updates)', icon: 'COACH', action: () => WeeklyCheckinModal.open() },
      { id: 'act-sync', category: 'Action', title: 'Sync Now (Fitatu & Health Connect)', icon: 'SYNC', action: () => document.getElementById('sync-now-btn')?.click() },
      { id: 'act-log', category: 'Action', title: 'Log Daily Entry (Weight & Calories)', icon: 'LOG', action: () => this._triggerLogWidget() },
      { id: 'act-toggle-theme', category: 'Action', title: 'Toggle Light / Dark Theme', icon: 'THEME', action: () => ThemeManager.toggleTheme() },
      { id: 'act-export', category: 'Action', title: 'Export Application Settings & Data', icon: 'EXP', action: () => document.getElementById('settings-export-btn')?.click() },

      // Workspace Tabs
      { id: 'tab-overview', category: 'Workspace Tab', title: 'Switch to Overview Tab', icon: 'TAB', action: () => this._switchTab('overview') },
      { id: 'tab-nutrition', category: 'Workspace Tab', title: 'Switch to Nutrition Tab', icon: 'TAB', action: () => this._switchTab('nutrition') },
      { id: 'tab-analytics', category: 'Workspace Tab', title: 'Switch to Lab Tab', icon: 'TAB', action: () => this._switchTab('analytics') },

      // Ranges
      { id: 'range-7', category: 'Range', title: 'Analysis Range: Last 7 Days', icon: '7D', action: () => this._setRangeDays(7) },
      { id: 'range-30', category: 'Range', title: 'Analysis Range: Last 30 Days (Default)', icon: '30D', action: () => this._setRangeDays(30) },
      { id: 'range-90', category: 'Range', title: 'Analysis Range: Last 90 Days', icon: '90D', action: () => this._setRangeDays(90) },
      { id: 'range-all', category: 'Range', title: 'Analysis Range: All Data', icon: 'ALL', action: () => this._setRangeDays('all') },
      { id: 'range-phase', category: 'Range', title: 'Analysis Range: This Phase', icon: 'PHS', action: () => this._setRangeDays('phase') },
      { id: 'act-inspect-day', category: 'Action', title: 'Inspect latest day', icon: 'DAY', action: () => this._inspectLatestDay() },
    ];

    // Add Widget Jump Commands dynamically from DOM
    const widgets = document.querySelectorAll('.bento-widget');
    widgets.forEach((w) => {
      const header = w.querySelector('.widget-header, .glance-title');
      const title = header ? header.textContent.trim() : w.id;
      if (title && w.id) {
        commands.push({
          id: `widget-${w.id}`,
          category: 'Jump to Widget',
          title: title,
          icon: 'GO',
          action: () => this._jumpToWidget(w.id),
        });
      }
    });

    return commands;
  },

  _renderResults() {
    const rawQuery = this._inputEl.value.trim();
    const query = rawQuery.toLowerCase();
    const all = this._getAllCommands();

    const parsedLog = parseQuickLogInput(rawQuery, { unit: UnitFormatter.getUnitLabel() });
    const quickItems = parsedLog
      ? [
          {
            id: 'quick-log-commit',
            category: 'Quick Log',
            icon: '+LOG',
            title: parsedLog.summary,
            action: () => this._commitQuickLog(parsedLog),
          },
        ]
      : [];

    if (!query) {
      this._filteredItems = all;
    } else {
      const matched = all.filter((item) =>
        item.title.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query)
      );
      this._filteredItems = [...quickItems, ...matched];
    }

    if (this._filteredItems.length === 0) {
      this._resultsEl.innerHTML = `<div class="command-palette-empty">No matching commands found for "${query}"</div>`;
      return;
    }

    let html = '';
    let currentCategory = '';

    this._filteredItems.forEach((item, index) => {
      if (item.category !== currentCategory) {
        currentCategory = item.category;
        html += `<div class="command-category-title">${currentCategory}</div>`;
      }
      const isSelected = index === this._selectedIndex;
      html += `
        <div class="command-item ${isSelected ? 'selected' : ''}" data-index="${index}">
          <span class="command-item-icon">${item.icon}</span>
          <span class="command-item-title">${item.title}</span>
        </div>
      `;
    });

    this._resultsEl.innerHTML = html;

    // Add click listeners to item rows
    this._resultsEl.querySelectorAll('.command-item').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.getAttribute('data-index'), 10);
        if (this._filteredItems[idx]) {
          this._execute(this._filteredItems[idx]);
        }
      });
    });

    this._highlightSelected();
  },

  _highlightSelected() {
    const items = this._resultsEl.querySelectorAll('.command-item');
    items.forEach((el, i) => {
      if (i === this._selectedIndex) {
        el.classList.add('selected');
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else {
        el.classList.remove('selected');
      }
    });
  },

  _execute(item) {
    this.close();
    if (typeof item.action === 'function') {
      item.action();
    }
  },

  _setRangeDays(days) {
    const presetBtn = document.querySelector(`.preset-btn[data-range="${days}"]`);
    if (presetBtn) {
      presetBtn.click();
    }
  },

  _switchTab(tab) {
    import('../workspaceTabs.js').then(({ WorkspaceTabs }) => {
      WorkspaceTabs.setTab(tab);
    });
  },

  _jumpToWidget(widgetId) {
    const el = document.getElementById(widgetId);
    if (el) {
      const tab = el.dataset.tab;
      Promise.all([
        import('../widgetVisibility.js'),
        import('../workspaceTabs.js'),
      ]).then(([{ WidgetVisibility }, { WorkspaceTabs }]) => {
        if (tab && tab !== 'all') WorkspaceTabs.setTab(tab);
        WidgetVisibility.show(widgetId);
        el.classList.remove('widget-collapsed');
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('widget-highlight-glow');
        setTimeout(() => el.classList.remove('widget-highlight-glow'), 2000);
      });
    }
  },

  _inspectLatestDay() {
    import('../dayInspector.js').then(({ DayInspector }) => DayInspector.openLatest());
  },

  _triggerLogWidget() {
    import('../dayInspector.js').then(({ DayInspector }) => DayInspector.openToday());
  },

  async _commitQuickLog(parsed) {
    ManualEntryService.upsert(parsed.dateStr, {
      weight: parsed.weightKg,
      calories: parsed.calories,
      protein: parsed.protein,
      carbs: parsed.carbs,
      fat: parsed.fat,
      tags: parsed.tags?.length ? parsed.tags : undefined,
    });
    try {
      const fetched = await DataService.fetchData();
      const raw = ManualEntryService.mergeInto(fetched);
      const merged = DataService.mergeRawData(raw);
      SettingsPanel.reprocessFromMerged(merged);
    } catch (err) {
      console.error('[CommandPalette] Quick log reprocess failed:', err);
    }
    Utils.showStatusMessage(parsed.summary, 'success', 2600);
  }
};
