// js/core/manualEntryService.js
// Persists manually-entered weight/calorie records to localStorage and
// merges them with data.json on load so the app works even without the backend.

const STORAGE_KEY = "weightInsiderManualEntriesV1";

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function _pushToServer(entries) {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  fetch("/api/manual-entries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries }),
  }).catch(() => {
    // Offline or static hosting — localStorage remains authoritative
  });
}

function save(entries, { push = true } = {}) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Quota exceeded — silently ignore
  }
  if (push) _pushToServer(entries);
}

export const CONTEXT_TAGS = [
  "High Sodium",
  "Refeed",
  "Travel",
  "Poor Sleep",
  "Soreness",
];

export const ManualEntryService = {
  async syncFromServer() {
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    try {
      const res = await fetch(`/api/manual-entries?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.entries || typeof data.entries !== "object") return;
      const local = load();
      const merged = { ...data.entries, ...local };
      save(merged, { push: false });
    } catch {
      // Static deploy or offline — skip silently
    }
  },
  /**
   * Returns the raw stored entries object: { "YYYY-MM-DD": { weight?, calories?, protein?, carbs?, fat?, tags? } }
   */
  getAll() {
    return load();
  },

  /**
   * Saves or updates a manual entry for the given date.
   * Fields that are null/undefined are ignored (existing values kept).
   * @param {string} dateStr - "YYYY-MM-DD"
   * @param {{ weight?: number|null, calories?: number|null, protein?: number|null|"", carbs?: number|null|"", fat?: number|null|"", tags?: string[] }} fields
   */
  upsert(dateStr, fields) {
    const entries = load();
    if (!entries[dateStr]) entries[dateStr] = {};
    if (fields.weight != null && fields.weight !== "" && !isNaN(fields.weight)) {
      entries[dateStr].weight = Number(fields.weight);
    }
    if (fields.calories != null && fields.calories !== "" && !isNaN(fields.calories)) {
      entries[dateStr].calories = Math.round(Number(fields.calories));
    }
    for (const macroKey of ["protein", "carbs", "fat"]) {
      if (fields[macroKey] === "") {
        delete entries[dateStr][macroKey];
      } else if (fields[macroKey] != null && !isNaN(fields[macroKey])) {
        entries[dateStr][macroKey] = Math.round(Number(fields[macroKey]));
      }
    }
    if (Array.isArray(fields.tags)) {
      const cleanTags = [...new Set(fields.tags.map((t) => String(t).trim()).filter(Boolean))];
      if (cleanTags.length > 0) {
        entries[dateStr].tags = cleanTags;
      } else {
        delete entries[dateStr].tags;
      }
    }
    if (Object.keys(entries[dateStr]).length === 0) {
      delete entries[dateStr];
    }
    save(entries);
  },

  /**
   * Removes a manual entry for the given date.
   * @param {string} dateStr - "YYYY-MM-DD"
   */
  remove(dateStr) {
    const entries = load();
    delete entries[dateStr];
    save(entries);
  },

  /**
   * Merges manual entries into the raw data object returned by DataService.fetchData().
   * Manual entries take precedence for weight and calories only for dates where
   * the backend did not provide a value.
   * @param {object} rawDataObjects - The object from data.json
   * @returns {object} Merged raw data object
   */
  mergeInto(rawDataObjects) {
    const entries = load();
    if (Object.keys(entries).length === 0) return rawDataObjects;

    const merged = { ...rawDataObjects };
    // Ensure the maps exist
    merged.weights = { ...merged.weights };
    merged.calorieIntake = { ...merged.calorieIntake };
    merged.macroProtein = { ...(merged.macroProtein || merged.protein || {}) };
    merged.macroCarbs = { ...(merged.macroCarbs || merged.carbs || {}) };
    merged.macroFat = { ...(merged.macroFat || merged.fat || {}) };
    merged.contextTags = { ...(merged.contextTags || {}) };

    for (const [dateStr, entry] of Object.entries(entries)) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.weight != null) {
        merged.weights[dateStr] = entry.weight;
      }
      if (entry.calories != null) {
        merged.calorieIntake[dateStr] = entry.calories;
      }
      if (entry.protein != null) {
        merged.macroProtein[dateStr] = entry.protein;
      }
      if (entry.carbs != null) {
        merged.macroCarbs[dateStr] = entry.carbs;
      }
      if (entry.fat != null) {
        merged.macroFat[dateStr] = entry.fat;
      }
      if (Array.isArray(entry.tags) && entry.tags.length > 0) {
        merged.contextTags[dateStr] = [...entry.tags];
      }
    }

    return merged;
  },
};
