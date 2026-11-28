export const NEVER_AUTO_HIDE = new Set([
  "today-glance-card",
  "chart-section",
  "goal-widget",
  "weekly-review-card",
  "recent-log-card",
  "data-health-card",
]);

function count(data, pred) {
  return (Array.isArray(data) ? data : []).filter(pred).length;
}

/**
 * Widget ids that currently have no series, matching renderer empty gates.
 */
export function emptyWidgetIds(state = {}) {
  const processed = state.processedData || [];
  const filtered = Array.isArray(state.filteredData) ? state.filteredData : processed;
  const phases = state.periodizationPhases || [];
  const n = processed.length;
  const nf = filtered.length;

  const calorieDays = count(filtered, (d) => d.calorieIntake != null && isFinite(d.calorieIntake) && d.calorieIntake > 0);
  const empty = [];

  const hide = (id, cond) => {
    if (cond && !NEVER_AUTO_HIDE.has(id)) empty.push(id);
  };

  hide("calorie-heatmap-card", n < 7);
  hide("nutrition-audit-card", nf < 7 || calorieDays < 7);
  hide("periodization-card", !phases.length);
  hide("metabolic-adaptation-card", n < 28);

  return empty;
}
