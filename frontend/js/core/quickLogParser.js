// js/core/quickLogParser.js
// Parses shorthand quick-log input strings like "73.8 2150 #sodium" or "165p 200c 65f".

const TAG_ALIASES = new Map([
  ["sodium", "High Sodium"],
  ["salt", "High Sodium"],
  ["highsodium", "High Sodium"],
  ["refeed", "Refeed"],
  ["cheat", "Refeed"],
  ["travel", "Travel"],
  ["sleep", "Poor Sleep"],
  ["tired", "Poor Sleep"],
  ["poorsleep", "Poor Sleep"],
  ["sore", "Soreness"],
  ["soreness", "Soreness"],
]);

function formatLocalDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Parses shorthand text into a manual log patch.
 * Returns null if the input looks like a navigation/command query rather than log entries.
 *
 * Examples:
 * - "73.8 2150" -> today, weight 73.8 kg, calories 2150
 * - "74.2kg 1950kcal #sodium" -> today, weight 74.2 kg, calories 1950, tags ["High Sodium"]
 * - "yesterday 2200 160p 210c 70f" -> yesterday, calories 2200, protein 160, carbs 210, fat 70
 *
 * @param {string} rawText
 * @param {object} [options]
 * @param {string} [options.unit='kg'] - 'kg' or 'lb' for bare weight values
 * @param {Date} [options.now]
 */
export function parseQuickLogInput(rawText, options = {}) {
  const text = String(rawText || "").trim();
  if (!text) return null;

  const unit = options.unit === "lb" ? "lb" : "kg";
  const now = options.now instanceof Date ? options.now : new Date();
  let dateStr = formatLocalDate(now);

  const tokens = text.split(/\s+/).filter(Boolean);
  let weightKg = null;
  let calories = null;
  let protein = null;
  let carbs = null;
  let fat = null;
  const tags = [];
  let matchedAny = false;

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (/^\d{4}-\d{2}-\d{2}$/.test(lower)) {
      dateStr = lower;
      continue;
    }
    if (lower === "today") {
      dateStr = formatLocalDate(now);
      continue;
    }
    if (lower === "yesterday") {
      const yd = new Date(now);
      yd.setDate(yd.getDate() - 1);
      dateStr = formatLocalDate(yd);
      continue;
    }

    if (lower.startsWith("#")) {
      const key = lower.slice(1).replace(/[^a-z]/g, "");
      const mapped = TAG_ALIASES.get(key);
      if (mapped && !tags.includes(mapped)) {
        tags.push(mapped);
        matchedAny = true;
      }
      continue;
    }

    // Explicit macros: 165p, 210c, 70f
    const macroMatch = lower.match(/^(\d{1,4})(p|pro|protein|c|carb|carbs|f|fat)$/);
    if (macroMatch) {
      const val = parseInt(macroMatch[1], 10);
      const kind = macroMatch[2][0];
      if (kind === "p" && val <= 600) {
        protein = val;
        matchedAny = true;
        continue;
      }
      if (kind === "c" && val <= 1200) {
        carbs = val;
        matchedAny = true;
        continue;
      }
      if (kind === "f" && val <= 400) {
        fat = val;
        matchedAny = true;
        continue;
      }
    }

    // Explicit calories: 2150kcal / 2150cal / 2150k
    const calExplicit = lower.match(/^(\d{3,5})(?:kcal|cal|k)$/);
    if (calExplicit) {
      const val = parseInt(calExplicit[1], 10);
      if (val >= 200 && val <= 15000) {
        calories = val;
        matchedAny = true;
        continue;
      }
    }

    // Explicit weight: 73.8kg / 162lb / 162lbs
    const weightExplicit = lower.match(/^(\d{2,3}(?:[.,]\d{1,2})?)(kg|lb|lbs)$/);
    if (weightExplicit) {
      const rawNum = parseFloat(weightExplicit[1].replace(",", "."));
      const isLb = weightExplicit[2].startsWith("lb");
      if (isFinite(rawNum) && rawNum >= 25 && rawNum <= 600) {
        weightKg = isLb ? Math.round((rawNum / 2.20462262) * 100) / 100 : rawNum;
        matchedAny = true;
        continue;
      }
    }

    // Bare number: decimal or 25..349 -> weight; 350..15000 integer -> calories
    const bareMatch = lower.match(/^(\d{2,5}(?:[.,]\d{1,2})?)$/);
    if (bareMatch) {
      const rawNum = parseFloat(bareMatch[1].replace(",", "."));
      const hasDecimal = /[.,]/.test(bareMatch[1]);
      if (hasDecimal || (rawNum >= 25 && rawNum < 350)) {
        if (weightKg == null) {
          weightKg = unit === "lb" ? Math.round((rawNum / 2.20462262) * 100) / 100 : rawNum;
          matchedAny = true;
          continue;
        }
      } else if (rawNum >= 350 && rawNum <= 15000) {
        if (calories == null) {
          calories = Math.round(rawNum);
          matchedAny = true;
          continue;
        }
      }
    }

    // Any unrecognized non-numeric word means it's probably a text search command, not a pure log
    return null;
  }

  if (!matchedAny) return null;

  const parts = [];
  if (weightKg != null) parts.push(`${weightKg.toFixed(1)} kg`);
  if (calories != null) parts.push(`${calories.toLocaleString()} kcal`);
  if (protein != null || carbs != null || fat != null) {
    parts.push(`${protein ?? "–"}P / ${carbs ?? "–"}C / ${fat ?? "–"}F`);
  }
  if (tags.length) parts.push(tags.map((t) => `#${t}`).join(" "));

  return {
    dateStr,
    weightKg,
    calories,
    protein,
    carbs,
    fat,
    tags,
    summary: `Log ${dateStr}: ${parts.join(" · ")}`,
  };
}
