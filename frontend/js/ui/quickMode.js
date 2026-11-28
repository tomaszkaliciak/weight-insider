// js/ui/quickMode.js
// Ultra-lightweight /?quick=1 morning weigh-in & calorie entry shell without D3/chart overhead.

import { ManualEntryService, CONTEXT_TAGS } from "../core/manualEntryService.js";
import { UnitFormatter } from "../core/unitFormatter.js";
import { Utils } from "../core/utils.js";

export const QuickMode = {
  isActive() {
    if (typeof window === "undefined") return false;
    return new window.URLSearchParams(window.location.search).get("quick") === "1";
  },

  async mount() {
    if (typeof document === "undefined") return;
    await ManualEntryService.syncFromServer();
    const todayStr = Utils.formatDate(new Date());
    const existing = ManualEntryService.getAll()[todayStr] || {};
    const unit = UnitFormatter.getUnitLabel();
    const existingWeight = existing.weight != null ? UnitFormatter.formatWeight(existing.weight, 1) : "";
    const selectedTags = new Set(Array.isArray(existing.tags) ? existing.tags : []);

    document.body.classList.add("quick-mode-body");
    document.body.innerHTML = `
      <main class="quick-shell">
        <div class="quick-card">
          <div class="quick-header">
            <span class="quick-title">Weight Insights · Quick Log</span>
            <span class="quick-date">${todayStr}</span>
          </div>
          <form id="quick-log-form" class="quick-form">
            <label class="quick-field">
              <span>Morning Weight (${unit})</span>
              <input type="number" id="quick-weight" step="any" min="20" max="300" inputmode="decimal" placeholder="e.g. 73.8" value="${existingWeight}" autofocus />
            </label>
            <label class="quick-field">
              <span>Calories (kcal)</span>
              <input type="number" id="quick-calories" step="any" min="0" max="15000" inputmode="numeric" placeholder="e.g. 2150" value="${existing.calories ?? ""}" />
            </label>
            <div class="quick-field">
              <span>Context Tags</span>
              <div class="di-tag-chips" id="quick-tag-chips">
                ${CONTEXT_TAGS.map((tag) => `
                  <button type="button" class="di-tag-chip ${selectedTags.has(tag) ? "active" : ""}" data-quick-tag="${tag}" aria-pressed="${selectedTags.has(tag)}">${tag}</button>
                `).join("")}
              </div>
            </div>
            <div id="quick-status" class="quick-status" aria-live="polite"></div>
            <div class="quick-actions">
              <button type="submit" class="btn-primary quick-save-btn">Save Entry</button>
              <a href="/" class="btn-secondary quick-open-full">Full Dashboard</a>
            </div>
          </form>
        </div>
      </main>
    `;

    document.querySelectorAll("[data-quick-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = !btn.classList.contains("active");
        btn.classList.toggle("active", next);
        btn.setAttribute("aria-pressed", String(next));
      });
    });

    document.getElementById("quick-log-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const weightVal = parseFloat(document.getElementById("quick-weight")?.value);
      const calVal = parseFloat(document.getElementById("quick-calories")?.value);
      const tags = Array.from(document.querySelectorAll("[data-quick-tag].active")).map((b) => b.dataset.quickTag);

      const hasWeight = !isNaN(weightVal) && weightVal > 0;
      const hasCal = !isNaN(calVal) && calVal >= 0;
      if (!hasWeight && !hasCal && tags.length === 0) {
        const status = document.getElementById("quick-status");
        if (status) status.textContent = "Enter weight, calories, or a tag.";
        return;
      }

      ManualEntryService.upsert(todayStr, {
        weight: hasWeight ? UnitFormatter.toKg(weightVal) : null,
        calories: hasCal ? calVal : null,
        tags,
      });

      const status = document.getElementById("quick-status");
      if (status) status.textContent = `Saved ${todayStr}.`;
    });
  },
};
