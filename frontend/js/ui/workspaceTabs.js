// js/ui/workspaceTabs.js
// Manages top-level workspace tabs (Overview | Nutrition & Energy | Analytics)
// above the responsive bento grid, persisting selection and refreshing D3 charts on switch.

import { ResizeHandler } from "../interactions/resizeHandler.js";
import { WidgetVisibility } from "./widgetVisibility.js";

const STORAGE_KEY = "weightInsiderWorkspaceTabV1";
const VALID_TABS = ["overview", "nutrition", "analytics"];

const TAB_CONFIG = [
  { id: "overview", label: "Overview" },
  { id: "nutrition", label: "Nutrition" },
  { id: "analytics", label: "Analytics" },
];

export const WorkspaceTabs = {
  _activeTab: "overview",
  _navEl: null,

  init() {
    const saved = this._loadSavedTab();
    if (saved) this._activeTab = saved;

    this._navEl = document.getElementById("workspace-tabs");
    this._renderNav();
    this._applyVisibility();
  },

  _loadSavedTab() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return VALID_TABS.includes(saved) ? saved : null;
    } catch {
      return null;
    }
  },

  _saveTab(tab) {
    try {
      localStorage.setItem(STORAGE_KEY, tab);
    } catch {
      // Ignore storage errors
    }
  },

  getActiveTab() {
    return this._activeTab;
  },

  setTab(tab) {
    if (!VALID_TABS.includes(tab) || this._activeTab === tab) {
      return;
    }
    this._activeTab = tab;
    this._saveTab(tab);
    this._renderNav();
    this._applyVisibility();

    // Let newly revealed containers settle before measuring SVG widths
    if (typeof requestAnimationFrame === "function" && typeof document !== "undefined") {
      requestAnimationFrame(() => {
        ResizeHandler.handleResize?.flush?.();
        document.dispatchEvent(
          new CustomEvent("workspace:tabChanged", { detail: { tab } }),
        );
      });
    }
  },

  _renderNav() {
    if (!this._navEl) return;
    this._navEl.setAttribute("role", "tablist");
    this._navEl.innerHTML = TAB_CONFIG.map((t) => {
      const active = t.id === this._activeTab;
      return `
        <button
          type="button"
          class="workspace-tab-btn ${active ? "active" : ""}"
          data-workspace-tab="${t.id}"
          role="tab"
          aria-selected="${active ? "true" : "false"}"
        >${t.label}</button>
      `;
    }).join("");

    this._navEl.querySelectorAll("[data-workspace-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        WidgetVisibility.setPresetHidden([]);
        this.setTab(btn.dataset.workspaceTab);
      });
    });
  },

  _applyVisibility() {
    if (typeof document === "undefined") return;
    const widgets = document.querySelectorAll(".bento-canvas > .bento-widget[data-tab]");
    widgets.forEach((widget) => {
      const tab = widget.dataset.tab;
      const visible = !tab || tab === "all" || tab === this._activeTab;
      if (visible) {
        delete widget.dataset.tabHidden;
      } else {
        widget.dataset.tabHidden = "true";
      }
    });
  },
};
