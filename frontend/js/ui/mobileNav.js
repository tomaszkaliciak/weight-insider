// js/ui/mobileNav.js
// Sticky mobile bottom tab bar (Overview | Nutrition | Analytics | + Log) shown <= 768px.

import { WorkspaceTabs } from "./workspaceTabs.js";
import { WidgetVisibility } from "./widgetVisibility.js";
import { DayInspector } from "./dayInspector.js";

const MOBILE_TABS = [
  {
    id: "overview",
    label: "Overview",
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>`,
  },
  {
    id: "nutrition",
    label: "Nutrition",
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V10"/><path d="M18 20V4"/><path d="M6 20v-4"/></svg>`,
  },
  {
    id: "analytics",
    label: "Analytics",
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`,
  },
];

export const MobileNav = {
  _bar: null,

  init() {
    if (typeof document === "undefined") return;
    if (document.getElementById("mobile-bottom-bar")) return;

    this._createBar();
    this._syncActiveTab(WorkspaceTabs.getActiveTab());

    document.addEventListener("workspace:tabChanged", (e) => {
      const nextTab = e.detail?.tab || WorkspaceTabs.getActiveTab();
      this._syncActiveTab(nextTab);
    });
  },

  _createBar() {
    const nav = document.createElement("nav");
    nav.id = "mobile-bottom-bar";
    nav.className = "mobile-bottom-bar";
    nav.setAttribute("aria-label", "Mobile workspace navigation");

    const tabButtons = MOBILE_TABS.map(
      (t) => `
        <button type="button" class="mobile-bar-btn" data-mobile-tab="${t.id}" aria-pressed="false">
          ${t.icon}
          <span>${t.label}</span>
        </button>
      `,
    ).join("");

    nav.innerHTML = `
      ${tabButtons}
      <button type="button" class="mobile-bar-btn mobile-bar-log" id="mobile-bar-log-btn" aria-label="Log today entry">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19"/>
          <line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        <span>Log</span>
      </button>
    `;

    document.body.appendChild(nav);
    this._bar = nav;

    nav.querySelectorAll("[data-mobile-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.mobileTab;
        WidgetVisibility.setPresetHidden([]);
        WorkspaceTabs.setTab(tab);
        this._syncActiveTab(tab);
        document.getElementById("workspace-tabs")?.nextElementSibling?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    });

    nav.querySelector("#mobile-bar-log-btn")?.addEventListener("click", () => {
      DayInspector.openToday();
    });
  },

  _syncActiveTab(activeTab) {
    if (!this._bar) return;
    this._bar.querySelectorAll("[data-mobile-tab]").forEach((btn) => {
      const isActive = btn.dataset.mobileTab === activeTab;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
  },
};
