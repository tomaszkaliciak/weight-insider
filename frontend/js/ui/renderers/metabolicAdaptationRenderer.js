// js/ui/renderers/metabolicAdaptationRenderer.js
// Detects and visualizes metabolic adaptation (TDEE decline/surge & NEAT flux)
// across Cut, Bulk, and Maintenance phases.

import { StateManager } from '../../core/stateManager.js';
import { StrategyService } from '../../core/strategyService.js';
import { RefeedService } from '../../core/refeedService.js';
import { resolveThisPhase, phaseLabel } from '../../core/phaseHelpers.js';
import { VisibilityManager } from '../visibilityManager.js';
import { CONFIG } from '../../config.js';
import * as d3 from 'd3';
import * as ss from 'simple-statistics';

const DAY_MS = 86400000;
const RANGE_MODES = [
    { id: '90d', label: '90D' },
    { id: 'phase', label: 'Phase' },
    { id: 'all', label: 'All' },
    { id: 'chart', label: 'Chart' },
];

function parsePointDate(d) {
    if (d?.date instanceof Date && !isNaN(d.date.getTime())) {
        return d.date;
    }
    const raw = d?.dateString || d?.date;
    if (!raw) return null;
    if (typeof raw === 'string' && /^\d{4}-\d{1,2}-\d{1,2}$/.test(raw)) {
        const [y, m, day] = raw.split('-').map(Number);
        const localDate = new Date(y, m - 1, day);
        return isNaN(localDate.getTime()) ? null : localDate;
    }
    const parsed = new Date(raw);
    return isNaN(parsed.getTime()) ? null : parsed;
}

function formatShortDate(date) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatSignedKcal(val) {
    const rounded = Math.round(val);
    return `${rounded >= 0 ? '+' : '−'}${Math.abs(rounded).toLocaleString()}`;
}

export const MetabolicAdaptationRenderer = {
    _container: null,
    _isVisible: false,
    _resizeObserver: null,
    _lastWidth: null,
    _rangeMode: '90d',

    init() {
        this._container = document.getElementById('metabolic-adaptation-content');
        if (!this._container) {
            console.warn('[MetabolicAdaptationRenderer] Container not found.');
            return;
        }

        VisibilityManager.observe(this._container.parentElement, (isVisible) => {
            this._isVisible = isVisible;
            if (isVisible) {
                this._render();
            }
        });

        const renderIfVisible = () => { if (this._isVisible) this._render(); };
        StateManager.subscribeToSpecificEvent('state:displayStatsUpdated', renderIfVisible);
        StateManager.subscribeToSpecificEvent('state:filteredDataChanged', renderIfVisible);
        StateManager.subscribeToSpecificEvent('state:periodizationPhasesChanged', renderIfVisible);
        StateManager.subscribeToSpecificEvent('state:initializationComplete', renderIfVisible);

        // Responsive resize: only re-render when horizontal width changes to avoid height-change loops
        if (typeof ResizeObserver !== 'undefined' && this._container.parentElement) {
            this._resizeObserver = new ResizeObserver((entries) => {
                const entry = entries[0];
                const newWidth = entry?.contentRect?.width ?? this._container?.parentElement?.clientWidth ?? 0;
                if (this._lastWidth != null && Math.abs(newWidth - this._lastWidth) <= 1) {
                    return;
                }
                this._lastWidth = newWidth;
                if (this._isVisible && newWidth > 0) this._render();
            });
            this._resizeObserver.observe(this._container.parentElement);
        }

        // Initial render check
        if (this._isVisible) {
            this._render();
        }
    },

    /**
     * Resolves the dataset for the selected range mode ('90d' | 'phase' | 'all' | 'chart').
     * Falls back cleanly if the requested slice has insufficient records.
     * @param {object} state
     * @param {string} [mode]
     * @returns {{ data: Array, effectiveMode: string, activePhase: object|null }}
     */
    _resolveDataForMode(state, mode = this._rangeMode) {
        const processed = Array.isArray(state?.processedData) ? state.processedData : [];
        const filtered = Array.isArray(state?.filteredData) ? state.filteredData : [];
        const phases = Array.isArray(state?.periodizationPhases) ? state.periodizationPhases : [];

        const lastProcessedDate = processed.length ? parsePointDate(processed[processed.length - 1]) : null;
        const activePhase = resolveThisPhase(phases, lastProcessedDate);

        if (mode === 'chart') {
            if (filtered.length >= 14) {
                return { data: filtered, effectiveMode: 'chart', activePhase };
            }
            return { data: processed, effectiveMode: 'all', activePhase };
        }

        if (mode === 'phase' && activePhase?.startDate) {
            const startMs = new Date(activePhase.startDate).getTime();
            const endMs = activePhase.endDate ? new Date(activePhase.endDate).getTime() : Infinity;
            const phaseSlice = processed.filter((d) => {
                const dt = parsePointDate(d);
                return dt && dt.getTime() >= startMs && dt.getTime() <= endMs;
            });
            if (phaseSlice.length >= 14) {
                return { data: phaseSlice, effectiveMode: 'phase', activePhase };
            }
        }

        if (mode === '90d' || mode === 'phase') {
            if (processed.length >= 14 && lastProcessedDate) {
                const cutoffDate = d3.timeDay.offset(lastProcessedDate, -90);
                cutoffDate.setHours(0, 0, 0, 0);
                const cutoffMs = cutoffDate.getTime();
                const slice90 = processed.filter((d) => {
                    const dt = parsePointDate(d);
                    return dt && dt.getTime() >= cutoffMs;
                });
                if (slice90.length >= 14) {
                    return {
                        data: slice90,
                        effectiveMode: slice90.length < processed.length ? '90d' : 'all',
                        activePhase,
                    };
                }
            }
        }

        return { data: processed, effectiveMode: 'all', activePhase };
    },

    /**
     * Calculates metabolic adaptation by comparing baseline vs current rolling TDEE.
     * Uses 'sma' or 'value' for weight (in kg), 'calorieIntake' for nutrition,
     * and elapsed calendar days for linear regression slopes.
     * @param {Array} data
     * @returns {object|null}
     */
    _calculateAdaptation(data) {
        if (!data || data.length < 14) {
            return null;
        }

        const datedData = data
            .map(d => ({ point: d, parsedDate: parsePointDate(d) }))
            .filter(item => item.parsedDate !== null);

        if (datedData.length < 14) {
            return null;
        }

        datedData.sort((a, b) => a.parsedDate.getTime() - b.parsedDate.getTime());

        const kcalsPerKg = CONFIG.KCALS_PER_KG || 7700;
        const windowSize = datedData.length >= 28
            ? 14
            : Math.min(14, Math.max(7, Math.floor(datedData.length / 3)));
        const minWeightSpanDays = Math.max(3, windowSize * 0.4);
        const tdeeSeries = [];
        let clampedCount = 0;

        for (let i = windowSize; i <= datedData.length; i++) {
            const windowSlice = datedData.slice(i - windowSize, i);

            const validIntakes = windowSlice
                .filter(({ point }) => point.calorieIntake != null && Number.isFinite(point.calorieIntake) && point.calorieIntake > 0)
                .map(({ point }) => point.calorieIntake);

            if (validIntakes.length < windowSize * 0.4) continue;

            const avgIntake = d3.mean(validIntakes);

            const weightEntries = windowSlice
                .filter(({ point }) => !(point.sma == null && (point.isOutlier || point.isWaterSpike)))
                .map(({ point, parsedDate }) => ({
                    ms: parsedDate.getTime(),
                    weight: point.sma ?? point.value,
                }))
                .filter(p => p.weight != null && Number.isFinite(p.weight));

            if (weightEntries.length < 2) continue;

            const firstMs = weightEntries[0].ms;
            const lastMs = weightEntries[weightEntries.length - 1].ms;
            const spanDays = (lastMs - firstMs) / DAY_MS;
            if (spanDays < minWeightSpanDays) continue;

            const regressionPoints = weightEntries.map(p => [
                (p.ms - firstMs) / DAY_MS,
                p.weight,
            ]);

            const line = ss.linearRegression(regressionPoints);
            if (!line || !Number.isFinite(line.m)) continue;

            const rateKgPerDay = line.m;

            // Raw TDEE = Intake - (Rate * KCALS_PER_KG)
            const rawTdee = avgIntake - (rateKgPerDay * kcalsPerKg);
            if (rawTdee < 1200 || rawTdee > 5000) clampedCount += 1;
            const tdee = Math.min(5000, Math.max(1200, rawTdee));

            const currentItem = datedData[i - 1];
            const currentWeight = currentItem.point.sma ?? currentItem.point.value;
            if (currentWeight == null || !Number.isFinite(currentWeight)) continue;

            const wearableTdee = currentItem.point.googleFitTDEE != null && Number.isFinite(currentItem.point.googleFitTDEE)
                ? currentItem.point.googleFitTDEE
                : null;

            tdeeSeries.push({
                date: currentItem.parsedDate,
                tdee: Math.round(tdee),
                weight: currentWeight,
                avgIntake: Math.round(avgIntake),
                wearableTdee,
            });
        }

        if (tdeeSeries.length < 7) {
            return null;
        }

        // Keep baseline and current spans non-overlapping even for short series (length >= 7)
        const span = Math.min(14, Math.max(3, Math.floor(tdeeSeries.length / 2)));
        const baselineSlice = tdeeSeries.slice(0, span);
        const currentSlice = tdeeSeries.slice(-span);

        const baselineTDEE = Math.round(d3.mean(baselineSlice, d => d.tdee));
        const currentTDEE = Math.round(d3.mean(currentSlice, d => d.tdee));

        const initialWeight = tdeeSeries[0].weight;
        const currentWeight = tdeeSeries[tdeeSeries.length - 1].weight;
        const weightLost = initialWeight - currentWeight;
        const expectedDrop = Math.round(weightLost * 25); // ~25 kcal/kg tissue mass

        // Attach mass-adjusted expected TDEE trajectory to each series point
        tdeeSeries.forEach((pt) => {
            const lostSoFar = initialWeight - pt.weight;
            pt.expectedTdee = Math.round(baselineTDEE - lostSoFar * 25);
        });

        const actualDrop = baselineTDEE - currentTDEE;
        const adaptiveDrop = actualDrop - expectedDrop;
        const adaptationPct = baselineTDEE > 0 ? (adaptiveDrop / baselineTDEE) * 100 : 0;

        // Wearable expenditure delta if both baseline and current spans have wearable data
        const baseWearables = baselineSlice.map(d => d.wearableTdee).filter(v => v != null);
        const currWearables = currentSlice.map(d => d.wearableTdee).filter(v => v != null);
        const wearableDelta = (baseWearables.length >= Math.min(4, span) && currWearables.length >= Math.min(4, span))
            ? Math.round(d3.mean(currWearables) - d3.mean(baseWearables))
            : null;

        // Coverage and confidence across calendar span
        const totalCalendarDays = Math.max(1, Math.round((datedData[datedData.length - 1].parsedDate - datedData[0].parsedDate) / DAY_MS) + 1);
        const calDays = datedData.filter(({ point }) => point.calorieIntake != null && Number.isFinite(point.calorieIntake) && point.calorieIntake > 0).length;
        const wtDays = datedData.filter(({ point }) => point.value != null && Number.isFinite(point.value)).length;
        const calorieCoverage = Math.min(100, Math.round((calDays / totalCalendarDays) * 100));
        const weightCoverage = Math.min(100, Math.round((wtDays / totalCalendarDays) * 100));
        const clampedRatio = tdeeSeries.length > 0 ? clampedCount / tdeeSeries.length : 0;

        let confidence = 'Moderate';
        if (tdeeSeries.length >= 28 && calorieCoverage >= 75 && weightCoverage >= 65 && clampedRatio < 0.1) {
            confidence = 'High';
        } else if (tdeeSeries.length < 14 || calorieCoverage < 50 || clampedRatio >= 0.2) {
            confidence = 'Low';
        }

        return {
            baselineTDEE,
            currentTDEE,
            weightLost,
            expectedDrop,
            actualDrop,
            adaptiveDrop: Math.round(adaptiveDrop),
            adaptationPct: Math.round(adaptationPct * 10) / 10,
            wearableDelta,
            calorieCoverage,
            weightCoverage,
            confidence,
            spanDays: totalCalendarDays,
            tdeeSeries
        };
    },

    _render() {
        if (!this._container) return;
        const state = StateManager.getState();
        const strategy = StrategyService.getStrategy();
        const phase = strategy?.phase || 'maintenance';
        const phases = Array.isArray(state?.periodizationPhases) ? state.periodizationPhases : [];

        const hasEnoughLogs = (arr) =>
            Array.isArray(arr) &&
            arr.length >= 14 &&
            arr.filter(d => d.calorieIntake != null && Number.isFinite(d.calorieIntake) && d.calorieIntake > 0 && (d.value != null || d.sma != null)).length >= 10;

        const resolved = this._resolveDataForMode(state, this._rangeMode);
        let { data, effectiveMode } = resolved;
        const { activePhase } = resolved;
        let metrics = hasEnoughLogs(data) ? this._calculateAdaptation(data) : null;
        if (!metrics && state.processedData && state.processedData !== data) {
            data = state.processedData;
            effectiveMode = 'all';
            metrics = hasEnoughLogs(data) ? this._calculateAdaptation(data) : null;
        }

        const rangeSwitcherHtml = `
            <div class="adaptation-range-tabs" role="group" aria-label="Adaptation analysis window">
                ${RANGE_MODES.map((m) => {
                    const disabled = m.id === 'phase' && !phases.length;
                    const active = effectiveMode === m.id || (this._rangeMode === m.id && effectiveMode === m.id);
                    return `<button type="button" class="adaptation-range-btn ${active ? 'active' : ''}" data-adapt-range="${m.id}" ${disabled ? 'disabled title="No detected phase yet"' : ''}>${m.label}</button>`;
                }).join('')}
            </div>
        `;

        if (!data || data.length < 14) {
            this._container.innerHTML = `
                <div class="adaptation-toolbar">
                    <span class="adaptation-meta">Need more history</span>
                    ${rangeSwitcherHtml}
                </div>
                <div class="empty-state-message">
                    <p>Need more data</p>
                    <small>At least 2–4 weeks of calorie and weight data are needed to detect metabolic adaptation. (Current: ${data ? data.length : 0} days)</small>
                </div>
            `;
            this._bindEvents();
            return;
        }

        const validData = data.filter(d => d.calorieIntake != null && Number.isFinite(d.calorieIntake) && d.calorieIntake > 0 && (d.value != null || d.sma != null));
        if (validData.length < 10) {
            this._container.innerHTML = `
                <div class="adaptation-toolbar">
                    <span class="adaptation-meta">${data.length} records</span>
                    ${rangeSwitcherHtml}
                </div>
                <div class="empty-state-message">
                    <p>Insufficient daily logs</p>
                    <small>Both daily calorie intake and scale weight entries are required to calculate energy flux.</small>
                </div>
            `;
            this._bindEvents();
            return;
        }

        if (!metrics) {
            this._container.innerHTML = `
                <div class="adaptation-toolbar">
                    <span class="adaptation-meta">${data.length} records</span>
                    ${rangeSwitcherHtml}
                </div>
                <div class="empty-state-message">
                    <p>Calculating baseline</p>
                    <small>Need additional consecutive days with weight and calorie logs to establish rolling TDEE trend.</small>
                </div>
            `;
            this._bindEvents();
            return;
        }

        const {
            baselineTDEE,
            currentTDEE,
            weightLost,
            expectedDrop,
            adaptiveDrop,
            adaptationPct,
            wearableDelta,
            calorieCoverage,
            confidence,
            tdeeSeries,
        } = metrics;

        const diffFromBaseline = currentTDEE - baselineTDEE;
        const adaptiveSurge = -adaptiveDrop;
        const massEffectKcal = -expectedDrop;
        const adaptiveShiftKcal = -adaptiveDrop;

        // Status and insights determined by phase and adaptation
        let statusColor;
        let statusTitle;
        let statusDetail;
        let recommendationTip = '';

        if (phase === 'maintenance') {
            if (Math.abs(diffFromBaseline) <= 100) {
                statusColor = 'var(--success-color, #10b981)';
                statusTitle = 'Optimal Maintenance Flux';
                statusDetail = `Expenditure is holding steady at <strong>${currentTDEE.toLocaleString()} kcal/d</strong> (${formatSignedKcal(diffFromBaseline)} vs baseline).`;
            } else if (diffFromBaseline > 100) {
                statusColor = 'var(--info-color, #3b82f6)';
                statusTitle = `Elevated Energy Flux (${formatSignedKcal(diffFromBaseline)} kcal)`;
                statusDetail = `Expenditure is running above baseline by <strong>${formatSignedKcal(diffFromBaseline)} kcal/d</strong>.`;
            } else {
                statusColor = 'var(--warning-color, #f59e0b)';
                statusTitle = `Slight Flux Dip (${formatSignedKcal(diffFromBaseline)} kcal)`;
                statusDetail = `Expenditure dipped slightly below baseline. Keep daily steps and spontaneous movement consistent.`;
            }
        } else if (phase === 'cut') {
            if (adaptiveDrop > 150) {
                statusColor = 'var(--danger-color, #ef4444)';
                statusTitle = 'High NEAT Downregulation';
                statusDetail = `Expenditure slowed by <strong>−${adaptiveDrop} kcal/d</strong> (${adaptationPct}%) beyond expected tissue mass loss.`;
                recommendationTip = `Consider a 1–2 week diet break around maintenance (~${currentTDEE.toLocaleString()} kcal/d) to restore NEAT and training output.`;
            } else if (adaptiveDrop > 60) {
                statusColor = 'var(--warning-color, #f59e0b)';
                statusTitle = 'Mild Adaptation';
                statusDetail = `Expenditure adapted by <strong>−${adaptiveDrop} kcal/d</strong> beyond mass loss — an expected conservation response.`;
                recommendationTip = `Keep daily step count intentional to limit subconscious NEAT drop.`;
            } else {
                statusColor = 'var(--success-color, #10b981)';
                statusTitle = 'Metabolism Robust';
                statusDetail = `Minimal metabolic slowdown detected (adaptive drop: <strong>${Math.max(0, adaptiveDrop)} kcal</strong>). Deficit is well-tolerated.`;
            }
        } else { // bulk
            if (adaptiveSurge >= 50) {
                statusColor = 'var(--info-color, #3b82f6)';
                statusTitle = 'Adaptive Thermogenesis Surge';
                statusDetail = `Spontaneous expenditure rose by <strong>+${adaptiveSurge} kcal/d</strong> beyond tissue mass gain.`;
                recommendationTip = `High energy flux detected — you may need +100–150 kcal/d to hold target gain rate.`;
            } else {
                statusColor = 'var(--success-color, #10b981)';
                statusTitle = 'Steady Bulking Flux';
                statusDetail = `Expenditure is tracking within expected boundaries for controlled mass gain.`;
            }
        }

        // Integrate RefeedService when cutting (overrides generic cut tip if a specific tier triggers)
        const refeed = RefeedService.analyze(state);
        let refeedHtml = '';
        if ((phase === 'cut' || refeed.inCut) && refeed.recommendation !== 'none' && !refeed.isDismissed) {
            const tierLabel = refeed.recommendation === 'diet-break-2w'
                ? '2-Week Diet Break'
                : refeed.recommendation === 'diet-break-1w'
                    ? '1-Week Diet Break'
                    : 'Scheduled Refeed Day';
            const reasonParts = [];
            if (refeed.cutWeeks > 0) reasonParts.push(`Cut wk ${refeed.cutWeeks}`);
            if (Math.abs(refeed.adaptationPct) >= 3) reasonParts.push(`${Math.abs(refeed.adaptationPct).toFixed(1)}% shift`);
            if (refeed.plateauDays >= 7) reasonParts.push(`${refeed.plateauDays}d plateau`);
            const targetText = refeed.targetCalories ? ` at ~${refeed.targetCalories.toLocaleString()} kcal/d` : '';
            refeedHtml = `
                <div class="adaptation-action-row">
                    <div class="adaptation-action-copy">
                        <strong>${tierLabel}${targetText}</strong>
                        ${reasonParts.length ? `<span class="adaptation-action-meta">(${reasonParts.join(' · ')})</span>` : ''}
                    </div>
                    <button type="button" class="adaptation-dismiss-btn" id="adapt-dismiss-refeed">Dismiss 7d</button>
                </div>
            `;
        } else if (recommendationTip) {
            refeedHtml = `<div class="adaptation-action-row"><div class="adaptation-action-copy">${recommendationTip}</div></div>`;
        }

        const thirdCardLabel = phase === 'cut' ? 'Adaptive Drop' : phase === 'maintenance' ? 'Flux Stability' : 'NEAT Surge';
        const thirdCardValue = phase === 'cut'
            ? `${adaptiveDrop > 0 ? '−' + adaptiveDrop : '0'} <span class="adaptation-unit">kcal</span>`
            : phase === 'maintenance'
                ? `${formatSignedKcal(diffFromBaseline)} <span class="adaptation-unit">kcal</span>`
                : `${formatSignedKcal(adaptiveSurge)} <span class="adaptation-unit">kcal</span>`;

        const windowLabel = effectiveMode === 'phase' && activePhase
            ? `${phaseLabel(activePhase.type)} phase`
            : effectiveMode === 'chart'
                ? 'Chart range'
                : effectiveMode === '90d'
                    ? 'Last 90d'
                    : 'All history';
        const dateSpanText = `${formatShortDate(tdeeSeries[0].date)} – ${formatShortDate(tdeeSeries[tdeeSeries.length - 1].date)}`;
        const weightChangeSign = -weightLost;
        const weightDeltaLabel = `${weightChangeSign >= 0 ? '+' : '−'}${Math.abs(weightChangeSign).toFixed(1)} kg`;

        const html = `
            <div class="adaptation-toolbar">
                <span class="adaptation-meta">
                    <span>${windowLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>${dateSpanText}</span>
                    <span aria-hidden="true">·</span>
                    <span class="adaptation-confidence adaptation-confidence--${confidence.toLowerCase()}">${confidence} conf. (${calorieCoverage}% kcal)</span>
                </span>
                ${rangeSwitcherHtml}
            </div>

            <div class="adaptation-status">
                <div class="adaptation-status-head">
                    <span class="adaptation-status-dot" style="background:${statusColor}"></span>
                    <span class="adaptation-status-title">${statusTitle}</span>
                    <span class="adaptation-phase-tag">${phase.toUpperCase()}</span>
                </div>
                <div class="adaptation-status-detail">${statusDetail}</div>
            </div>

            <div class="adaptation-metrics">
                <div class="adaptation-metric">
                    <span class="label">Baseline TDEE</span>
                    <span class="value">${baselineTDEE.toLocaleString()} <span class="adaptation-unit">kcal</span></span>
                </div>

                <div class="adaptation-metric">
                    <span class="label">Current TDEE</span>
                    <div class="value-group">
                        <span class="value">${currentTDEE.toLocaleString()} <span class="adaptation-unit">kcal</span></span>
                        <span class="diff ${diffFromBaseline < 0 ? 'negative' : 'positive'}">
                            ${formatSignedKcal(diffFromBaseline)} kcal
                        </span>
                    </div>
                </div>

                <div class="adaptation-metric">
                    <span class="label">${thirdCardLabel}</span>
                    <span class="value" style="color: ${statusColor}">
                        ${thirdCardValue}
                    </span>
                </div>
            </div>

            <div class="adaptation-breakdown">
                <div class="na-kv">
                    <span>Total TDEE Change</span>
                    <strong>${formatSignedKcal(diffFromBaseline)} kcal/d</strong>
                </div>
                <div class="na-kv">
                    <span>Mass Effect (${weightDeltaLabel})</span>
                    <strong>${formatSignedKcal(massEffectKcal)} kcal/d</strong>
                </div>
                <div class="na-kv">
                    <span>Adaptive / NEAT Shift</span>
                    <strong>${formatSignedKcal(adaptiveShiftKcal)} kcal/d</strong>
                </div>
                ${wearableDelta != null ? `
                <div class="na-kv">
                    <span>Wearable Output Δ</span>
                    <strong>${formatSignedKcal(wearableDelta)} kcal/d</strong>
                </div>` : ''}
                ${refeed.daysSinceLastRefeed != null ? `
                <div class="na-kv">
                    <span>Last Refeed</span>
                    <strong>${refeed.daysSinceLastRefeed === 0 ? 'Today' : `${refeed.daysSinceLastRefeed}d ago`}</strong>
                </div>` : ''}
            </div>

            <div class="adaptation-chart-wrap">
                <div class="adaptation-chart-head">
                    <span class="adaptation-legend-item"><i class="adaptation-legend-line adaptation-legend-line--actual"></i>Rolling TDEE</span>
                    <span class="adaptation-legend-item"><i class="adaptation-legend-line adaptation-legend-line--expected"></i>Expected (mass)</span>
                </div>
                <div class="adaptation-chart-container" id="tdee-trend-chart"></div>
            </div>

            ${refeedHtml}
        `;

        this._container.innerHTML = html;
        this._bindEvents();
        this._renderMiniChart(tdeeSeries, baselineTDEE);
    },

    _bindEvents() {
        if (!this._container) return;
        this._container.querySelectorAll('[data-adapt-range]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.adaptRange;
                if (!mode || mode === this._rangeMode) return;
                this._rangeMode = mode;
                this._render();
            });
        });

        const dismissBtn = document.getElementById('adapt-dismiss-refeed');
        if (dismissBtn) {
            dismissBtn.addEventListener('click', () => {
                RefeedService.dismiss();
                this._render();
            });
        }
    },

    _renderMiniChart(data, baseline) {
        const chartContainer = document.getElementById('tdee-trend-chart');
        if (!chartContainer || !data || data.length === 0) return;

        const width = chartContainer.clientWidth || chartContainer.offsetWidth || 300;
        const height = 124;
        if (width <= 40) return;

        const margin = { top: 12, right: 14, bottom: 22, left: 42 };
        const innerWidth = Math.max(20, width - margin.left - margin.right);
        const innerHeight = Math.max(20, height - margin.top - margin.bottom);

        d3.select('#tdee-trend-chart').selectAll('*').remove();

        const svg = d3.select('#tdee-trend-chart')
            .append('svg')
            .attr('width', width)
            .attr('height', height)
            .attr('viewBox', `0 0 ${width} ${height}`)
            .append('g')
            .attr('transform', `translate(${margin.left},${margin.top})`);

        const x = d3.scaleTime()
            .domain(d3.extent(data, d => d.date))
            .range([0, innerWidth]);

        const allY = data.flatMap(d => [d.tdee, d.expectedTdee ?? d.tdee]);
        const minVal = Math.min(baseline - 60, d3.min(allY) - 50);
        const maxVal = Math.max(baseline + 60, d3.max(allY) + 50);

        const y = d3.scaleLinear()
            .domain([minVal, maxVal])
            .range([innerHeight, 0])
            .nice();

        // Area under TDEE curve
        const area = d3.area()
            .x(d => x(d.date))
            .y0(innerHeight)
            .y1(d => y(d.tdee))
            .curve(d3.curveMonotoneX);

        const defs = svg.append('defs');
        const gradient = defs.append('linearGradient')
            .attr('id', 'tdee-area-gradient')
            .attr('x1', '0%').attr('y1', '0%')
            .attr('x2', '0%').attr('y2', '100%');

        gradient.append('stop')
            .attr('offset', '0%')
            .attr('stop-color', 'var(--primary-color, #4f46e5)')
            .attr('stop-opacity', 0.2);

        gradient.append('stop')
            .attr('offset', '100%')
            .attr('stop-color', 'var(--primary-color, #4f46e5)')
            .attr('stop-opacity', 0.01);

        svg.append('path')
            .datum(data)
            .attr('fill', 'url(#tdee-area-gradient)')
            .attr('d', area);

        // Baseline reference line
        svg.append('line')
            .attr('x1', 0)
            .attr('x2', innerWidth)
            .attr('y1', y(baseline))
            .attr('y2', y(baseline))
            .attr('stroke', 'var(--text-muted, #94a3b8)')
            .attr('stroke-width', 1)
            .attr('stroke-dasharray', '2 3')
            .attr('opacity', 0.65);

        // Baseline label
        svg.append('text')
            .attr('x', innerWidth - 2)
            .attr('y', Math.max(10, y(baseline) - 4))
            .attr('text-anchor', 'end')
            .attr('fill', 'var(--text-muted, #94a3b8)')
            .attr('font-size', '9px')
            .attr('font-weight', '600')
            .text(`Base: ${baseline.toLocaleString()}`);

        // Expected mass-adjusted TDEE dashed line
        if (data.some(d => d.expectedTdee != null)) {
            svg.append('path')
                .datum(data)
                .attr('fill', 'none')
                .attr('stroke', 'var(--text-secondary, #64748b)')
                .attr('stroke-width', 1.4)
                .attr('stroke-dasharray', '4 3')
                .attr('opacity', 0.85)
                .attr('d', d3.line()
                    .x(d => x(d.date))
                    .y(d => y(d.expectedTdee))
                    .curve(d3.curveMonotoneX)
                );
        }

        // Rolling TDEE line
        svg.append('path')
            .datum(data)
            .attr('fill', 'none')
            .attr('stroke', 'var(--primary-color, #4f46e5)')
            .attr('stroke-width', 2)
            .attr('d', d3.line()
                .x(d => x(d.date))
                .y(d => y(d.tdee))
                .curve(d3.curveMonotoneX)
            );

        // End point circle
        const lastPoint = data[data.length - 1];
        svg.append('circle')
            .attr('cx', x(lastPoint.date))
            .attr('cy', y(lastPoint.tdee))
            .attr('r', 3.5)
            .attr('fill', 'var(--primary-color, #4f46e5)')
            .attr('stroke', 'var(--panel-bg, #ffffff)')
            .attr('stroke-width', 1.5);

        // X Axis
        svg.append('g')
            .attr('transform', `translate(0,${innerHeight})`)
            .call(d3.axisBottom(x).ticks(Math.min(4, data.length)).tickFormat(d3.timeFormat('%b %d')))
            .call(g => g.select('.domain').attr('stroke', 'var(--border-color)'))
            .call(g => g.selectAll('.tick line').attr('stroke', 'var(--border-color)'))
            .call(g => g.selectAll('.tick text')
                .attr('fill', 'var(--text-muted)')
                .attr('font-size', '9px')
            );

        // Y Axis
        svg.append('g')
            .call(d3.axisLeft(y).ticks(3).tickFormat(d => `${Math.round(d)}`))
            .call(g => g.select('.domain').remove())
            .call(g => g.selectAll('.tick line').attr('stroke', 'var(--border-color)').attr('stroke-dasharray', '2 2').attr('x2', innerWidth))
            .call(g => g.selectAll('.tick text')
                .attr('fill', 'var(--text-muted)')
                .attr('font-size', '9px')
            );

        // Hover crosshair & compact tooltip
        const hoverGroup = svg.append('g').style('display', 'none');
        const hoverLine = hoverGroup.append('line')
            .attr('y1', 0)
            .attr('y2', innerHeight)
            .attr('stroke', 'var(--border-color)')
            .attr('stroke-width', 1);
        const hoverDot = hoverGroup.append('circle')
            .attr('r', 3.5)
            .attr('fill', 'var(--primary-color, #4f46e5)')
            .attr('stroke', 'var(--panel-bg, #ffffff)')
            .attr('stroke-width', 1.5);

        const tooltipEl = document.createElement('div');
        tooltipEl.className = 'adaptation-tooltip';
        tooltipEl.style.display = 'none';
        chartContainer.appendChild(tooltipEl);

        const bisectDate = d3.bisector(d => d.date).left;
        const onMove = (event) => {
            const [mx] = d3.pointer(event);
            const hoveredDate = x.invert(mx);
            const idx = Math.min(data.length - 1, Math.max(0, bisectDate(data, hoveredDate, 1)));
            const d0 = data[idx - 1];
            const d1 = data[idx];
            const pt = !d0 ? d1 : !d1 ? d0 : (hoveredDate - d0.date > d1.date - hoveredDate ? d1 : d0);
            if (!pt) return;

            const px = x(pt.date);
            const py = y(pt.tdee);
            hoverGroup.style('display', null);
            hoverLine.attr('x1', px).attr('x2', px);
            hoverDot.attr('cx', px).attr('cy', py);

            const expDelta = pt.expectedTdee != null ? pt.tdee - pt.expectedTdee : pt.tdee - baseline;
            tooltipEl.innerHTML = `
                <div class="adaptation-tt-date">${formatShortDate(pt.date)}</div>
                <div>TDEE <strong>${pt.tdee.toLocaleString()}</strong> · Exp <strong>${(pt.expectedTdee ?? baseline).toLocaleString()}</strong></div>
                <div>Gap <strong>${formatSignedKcal(expDelta)} kcal</strong> · ${pt.weight.toFixed(1)} kg</div>
            `;
            tooltipEl.style.display = 'block';
            const leftPct = Math.min(72, Math.max(4, ((px + margin.left) / width) * 100));
            tooltipEl.style.left = `${leftPct}%`;
        };

        const onLeave = () => {
            hoverGroup.style('display', 'none');
            tooltipEl.style('display', 'none');
        };

        svg.append('rect')
            .attr('width', innerWidth)
            .attr('height', innerHeight)
            .attr('fill', 'transparent')
            .style('cursor', 'crosshair')
            .on('mousemove', onMove)
            .on('mouseleave', onLeave);
    }
};
