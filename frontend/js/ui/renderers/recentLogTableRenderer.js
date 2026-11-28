// js/ui/renderers/recentLogTableRenderer.js
// Editable 14-day ledger allowing instant inline weight, calorie, macro, and tag updates.

import { StateManager } from "../../core/stateManager.js";
import * as Selectors from "../../core/selectors.js";
import { Utils } from "../../core/utils.js";
import { UnitFormatter } from "../../core/unitFormatter.js";
import { ManualEntryService, CONTEXT_TAGS } from "../../core/manualEntryService.js";
import { DataService } from "../../core/dataService.js";
import { SettingsPanel } from "../settingsPanel.js";
import { DayInspector } from "../dayInspector.js";

const LEDGER_DAYS = 14;
const DAY_MS = 86400000;

function buildLast14DateStrings(processedData) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const latestDataDate = processedData.length
    ? processedData[processedData.length - 1].date
    : today;
  const anchor = latestDataDate > today ? latestDataDate : today;
  const dates = [];
  for (let i = 0; i < LEDGER_DAYS; i++) {
    const dt = new Date(anchor.getTime() - i * DAY_MS);
    dates.push(Utils.formatDate(dt));
  }
  return dates;
}

export const RecentLogTableRenderer = {
  _container: null,

  init() {
    this._container = document.getElementById("recent-log-content");
    if (!this._container) return;

    const render = () => this._render();
    StateManager.subscribeToSpecificEvent("state:displayStatsUpdated", render);
    StateManager.subscribeToSpecificEvent("state:filteredDataChanged", render);
    StateManager.subscribeToSpecificEvent("state:initializationComplete", render);

    if (StateManager.getState().isInitialized) {
      this._render();
    }
  },

  async _commitCell(dateStr, fields) {
    ManualEntryService.upsert(dateStr, fields);
    try {
      const fetched = await DataService.fetchData();
      const raw = ManualEntryService.mergeInto(fetched);
      const merged = DataService.mergeRawData(raw);
      SettingsPanel.reprocessFromMerged(merged);
      Utils.showStatusMessage(`Updated ${dateStr}.`, "success", 1800);
    } catch (err) {
      console.error("[RecentLogTableRenderer] Reprocess failed:", err);
      Utils.showStatusMessage("Saved locally (refresh if stats look stale).", "warn", 2500);
    }
  },

  _render() {
    if (!this._container) return;
    const state = StateManager.getState();
    const processed = Selectors.selectProcessedData(state) || [];
    const byDate = new Map(processed.map((d) => [d.dateString, d]));
    const manualAll = ManualEntryService.getAll();
    const unit = UnitFormatter.getUnitLabel();
    const dates = buildLast14DateStrings(processed);

    const rowsHtml = dates
      .map((dateStr) => {
        const day = byDate.get(dateStr);
        const manual = manualAll[dateStr] || {};
        const dt = new Date(`${dateStr}T00:00:00`);
        const dateLabel = isNaN(dt.getTime()) ? dateStr : Utils.formatDateShort(dt);
        const rawWeightKg = manual.weight ?? day?.value ?? null;
        const weightVal = rawWeightKg != null ? UnitFormatter.formatWeight(rawWeightKg, 1) : "";
        const smaVal = day?.sma != null ? `${UnitFormatter.formatWeight(day.sma, 1)}` : "—";
        const calVal = manual.calories ?? day?.calorieIntake ?? "";
        const proVal = manual.protein ?? (day?.protein != null ? Math.round(day.protein) : "");
        const carbVal = manual.carbs ?? (day?.carbs != null ? Math.round(day.carbs) : "");
        const fatVal = manual.fat ?? (day?.fat != null ? Math.round(day.fat) : "");
        const tags = Array.isArray(manual.tags)
          ? manual.tags
          : Array.isArray(day?.tags)
            ? day.tags
            : [];
        const flags = day?.isWaterSpike
          ? `<span class="ledger-flag water" title="Detected water spike">W</span>`
          : day?.isOutlier
            ? `<span class="ledger-flag outlier" title="Statistical outlier">!</span>`
            : "";

        return `
          <tr data-date="${dateStr}">
            <td class="ledger-date-cell">${dateLabel} ${flags}</td>
            <td><input type="number" class="ledger-input" data-field="weight" step="any" min="20" max="300" placeholder="—" value="${weightVal}" aria-label="Weight ${dateStr}" /></td>
            <td class="ledger-num-muted">${smaVal}</td>
            <td><input type="number" class="ledger-input" data-field="calories" step="any" min="0" max="15000" placeholder="—" value="${calVal}" aria-label="Calories ${dateStr}" /></td>
            <td><input type="number" class="ledger-input ledger-input--sm" data-field="protein" step="1" min="0" max="800" placeholder="—" value="${proVal}" aria-label="Protein ${dateStr}" /></td>
            <td><input type="number" class="ledger-input ledger-input--sm" data-field="carbs" step="1" min="0" max="1500" placeholder="—" value="${carbVal}" aria-label="Carbs ${dateStr}" /></td>
            <td><input type="number" class="ledger-input ledger-input--sm" data-field="fat" step="1" min="0" max="500" placeholder="—" value="${fatVal}" aria-label="Fat ${dateStr}" /></td>
            <td class="ledger-tags-cell">
              ${CONTEXT_TAGS.slice(0, 3)
                .map((tag) => {
                  const active = tags.includes(tag);
                  const shortTag = tag === "High Sodium" ? "Sodium" : tag;
                  return `<button type="button" class="ledger-tag-btn ${active ? "active" : ""}" data-tag="${tag}">${shortTag}</button>`;
                })
                .join("")}
            </td>
            <td class="ledger-act-cell">
              <button type="button" class="ledger-open-btn" data-inspect-date="${dateStr}" title="Inspect full day">···</button>
            </td>
          </tr>
        `;
      })
      .join("");

    this._container.innerHTML = `
      <div class="ledger-wrap">
        <table class="ledger-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Scale (${unit})</th>
              <th>Trend</th>
              <th>Intake (kcal)</th>
              <th>P (g)</th>
              <th>C (g)</th>
              <th>F (g)</th>
              <th>Context</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>
    `;

    this._container.querySelectorAll(".ledger-input").forEach((input) => {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          input.blur();
        }
      });
      input.addEventListener("change", () => {
        const row = input.closest("tr");
        const dateStr = row?.dataset.date;
        const field = input.dataset.field;
        if (!dateStr || !field) return;
        const raw = input.value.trim();
        if (field === "weight") {
          const val = parseFloat(raw);
          if (!isNaN(val) && val > 0) {
            this._commitCell(dateStr, { weight: UnitFormatter.toKg(val) });
          }
        } else if (field === "calories") {
          const val = parseFloat(raw);
          if (!isNaN(val) && val >= 0) {
            this._commitCell(dateStr, { calories: Math.round(val) });
          }
        } else {
          if (raw === "") {
            this._commitCell(dateStr, { [field]: "" });
          } else {
            const val = parseFloat(raw);
            if (!isNaN(val) && val >= 0) {
              this._commitCell(dateStr, { [field]: Math.round(val) });
            }
          }
        }
      });
    });

    this._container.querySelectorAll(".ledger-tag-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const row = btn.closest("tr");
        const dateStr = row?.dataset.date;
        const tag = btn.dataset.tag;
        if (!dateStr || !tag) return;
        const existing = ManualEntryService.getAll()[dateStr]?.tags
          || byDate.get(dateStr)?.tags
          || [];
        const nextTags = existing.includes(tag)
          ? existing.filter((t) => t !== tag)
          : [...existing, tag];
        this._commitCell(dateStr, { tags: nextTags });
      });
    });

    this._container.querySelectorAll("[data-inspect-date]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dateStr = btn.dataset.inspectDate;
        if (!dateStr) return;
        DayInspector.openDate(new Date(`${dateStr}T00:00:00`));
      });
    });
  },
};
