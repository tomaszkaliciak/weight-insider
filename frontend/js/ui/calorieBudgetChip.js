// js/ui/calorieBudgetChip.js
// Header chip showing today's calorie target synchronized with AdaptiveMacroCoach & StrategyService.

import { StateManager } from "../core/stateManager.js";
import { SettingsService } from "../core/settingsService.js";
import { AdaptiveMacroCoach } from "../core/adaptiveMacroCoach.js";
import { Utils } from "../core/utils.js";

let _chip, _popover, _valueEl, _tdeeEl, _adjEl, _loggedEl, _barEl, _mainToggle;
let _open = false;

function _update() {
  const state = StateManager.getState();
  const stats = state.displayStats || {};
  const settings = state.settings || {};
  const useMaintenance = Boolean(settings.budgetUseMaintenance);

  const glance = AdaptiveMacroCoach.getTodayGlance(state);
  const plan = glance.plan;
  const tdee = plan?.tdee ?? stats.avgTDEE_Adaptive ?? stats.avgTDEE_WgtChange ?? stats.avgExpenditureGFit ?? null;
  const target = useMaintenance ? tdee : (glance.dailyCalorieTarget ?? plan?.activeDailyCalorieTarget ?? null);
  const logged = glance.intake?.calories ?? null;

  if (_valueEl) {
    if (target != null) {
      _valueEl.textContent = Math.round(target).toLocaleString();
    } else if (!state.goal?.weight) {
      _valueEl.textContent = "Set goal";
    } else {
      _valueEl.textContent = "Needs TDEE";
    }
  }

  if (_chip) {
    _chip.classList.remove("budget-chip--on-track", "budget-chip--off-track");
    if (target != null && logged != null && logged > 0) {
      const ratio = logged / target;
      if (ratio >= 0.90 && ratio <= 1.10) _chip.classList.add("budget-chip--on-track");
      else if (ratio > 1.15) _chip.classList.add("budget-chip--off-track");
    }
  }

  const tdeeSource = stats.baselineTDEESource ?? "adaptive";
  if (_tdeeEl) {
    _tdeeEl.textContent = tdee != null ? `${Math.round(tdee).toLocaleString()} kcal (${tdeeSource})` : "No TDEE yet";
  }

  const adj = target != null && tdee != null ? Math.round(target - tdee) : null;
  if (_adjEl) {
    if (adj != null) {
      const sign = adj > 0 ? "+" : adj < 0 ? "−" : "";
      const dayLabel = useMaintenance
        ? " · Maintenance"
        : glance.dayType && glance.dayType !== "normal"
          ? ` · ${glance.dayType.charAt(0).toUpperCase() + glance.dayType.slice(1)}`
          : "";
      _adjEl.textContent = `${sign}${Math.abs(adj).toLocaleString()} kcal/day${dayLabel}`;
      _adjEl.className = "budget-popover-value " + (adj < 0 ? "budget-neg" : adj > 0 ? "budget-pos" : "");
    } else {
      _adjEl.textContent = "—";
      _adjEl.className = "budget-popover-value";
    }
  }

  if (_loggedEl) {
    let dateLabel = "";
    if (glance.dateString) {
      const parts = glance.dateString.split("-");
      if (parts.length === 3) {
        const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        dateLabel = ` (${Utils.formatDateShort(d)})`;
      }
    }
    _loggedEl.textContent =
      logged != null && logged > 0 ? `${Math.round(logged).toLocaleString()} kcal${dateLabel}` : "No calorie log";
  }

  if (_barEl && target != null && logged != null && logged > 0) {
    const pct = Math.min(150, Math.round((logged / target) * 100));
    _barEl.style.width = `${Math.min(100, pct)}%`;
    _barEl.className = "budget-popover-bar " + (pct > 110 ? "budget-bar-over" : pct >= 90 ? "budget-bar-ok" : "budget-bar-under");
  } else if (_barEl) {
    _barEl.style.width = "0";
  }

  const bankEl = document.getElementById("budget-popover-bank");
  const flex = glance.weeklyFlexBank;
  if (bankEl) {
    if (flex && flex.daysCount > 0) {
      const sign = flex.bankedKcal >= 0 ? "+" : "";
      const labelClass = flex.bankedKcal >= 0 ? "budget-pos" : "budget-neg";
      bankEl.innerHTML = `<span class="budget-popover-label">7d Flex Bank (${flex.daysCount}d)</span><span class="budget-popover-value ${labelClass}">${sign}${flex.bankedKcal.toLocaleString()} kcal</span>`;
    } else {
      bankEl.innerHTML = "";
    }
  }

  if (_mainToggle) _mainToggle.checked = useMaintenance;
}

function _positionPopover() {
  if (!_chip || !_popover) return;
  const rect = _chip.getBoundingClientRect();
  const top = Math.round(rect.bottom + 8);
  const right = Math.max(12, Math.round(window.innerWidth - rect.right));
  _popover.style.top = `${top}px`;
  _popover.style.right = `${right}px`;
}

function _togglePopover() {
  _open = !_open;
  if (_popover) {
    _popover.hidden = !_open;
  }
  _chip?.setAttribute("aria-expanded", String(_open));
  if (_open) {
    _positionPopover();
    _update();
  }
}

function _closePopover(e) {
  if (!_open) return;
  if (!_chip?.contains(e.target) && !_popover?.contains(e.target)) {
    _open = false;
    if (_popover) _popover.hidden = true;
    _chip?.setAttribute("aria-expanded", "false");
  }
}

export const CalorieBudgetChip = {
  init() {
    _chip     = document.getElementById("daily-budget-chip");
    _popover  = document.getElementById("budget-chip-popover");
    _valueEl  = document.getElementById("budget-chip-value");
    _tdeeEl   = document.getElementById("budget-popover-tdee");
    _adjEl    = document.getElementById("budget-popover-adj");
    _loggedEl = document.getElementById("budget-popover-logged");
    _barEl    = document.getElementById("budget-popover-bar");
    _mainToggle = document.getElementById("budget-maintenance-toggle");

    if (!_chip) return;

    _chip.addEventListener("click", (e) => {
      e.stopPropagation();
      _togglePopover();
    });
    document.addEventListener("click", _closePopover);

    if (_mainToggle) {
      _mainToggle.addEventListener("change", () => {
        SettingsService.save({ budgetUseMaintenance: _mainToggle.checked });
        StateManager.dispatch({
          type: "UPDATE_SETTINGS",
          payload: { budgetUseMaintenance: _mainToggle.checked },
        });
        _update();
        Utils.showStatusMessage(
          _mainToggle.checked ? "Budget chip now shows maintenance calories." : "Budget chip now follows your active strategy target.",
          "info",
          2500,
        );
      });
    }

    _chip.addEventListener("click", () => {
      if (!StateManager.getState().goal?.weight) {
        document.getElementById("goal-widget")?.scrollIntoView({ behavior: "smooth", block: "center" });
        document.getElementById("goalWeight")?.focus();
      }
    });

    StateManager.subscribeToSpecificEvent("state:displayStatsUpdated", _update);
    StateManager.subscribeToSpecificEvent("state:filteredDataChanged", _update);
    StateManager.subscribeToSpecificEvent("state:goalChanged", _update);
    StateManager.subscribeToSpecificEvent("state:settingsChanged", _update);
    StateManager.subscribeToSpecificEvent("state:initializationComplete", _update);
  },
};
