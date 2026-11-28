// js/ui/renderers/goalSimulatorRenderer.js
// Visualizes future weight projections based on different scenarios

import { StateManager, ActionTypes } from '../../core/stateManager.js';
import { Utils } from '../../core/utils.js';
import { GoalManager } from '../../core/goalManager.js';
import { StrategyService } from '../../core/strategyService.js';
import { VisibilityManager } from '../visibilityManager.js';
import * as Selectors from '../../core/selectors.js';
import * as d3 from 'd3';

export const GoalSimulatorRenderer = {
    _container: null,
    _isVisible: false,

    init() {
        this._container = document.getElementById('goal-simulator-content');
        if (!this._container) {
            console.warn('[GoalSimulatorRenderer] Container not found.');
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
        StateManager.subscribeToSpecificEvent('state:goalChanged', renderIfVisible);

        // Trigger initial render check
        if (this._isVisible) {
            this._render();
        }

    },

    /**
     * Generate projection data for a given rate (kg/week)
     */
    _projectScenario(startDate, startWeight, rateKgWeek, days = 90, volatility = 0) {
        const points = [];
        const rateKgDay = rateKgWeek / 7;

        for (let i = 0; i <= days; i += 7) { // Weekly points
            const date = d3.timeDay.offset(startDate, i);
            const expectedWeight = startWeight + (rateKgDay * i);

            // Confidence interval expands over time (Square root of time law)
            const weeks = i / 7;
            const errorMargin = volatility * Math.sqrt(weeks || 1);

            points.push({
                date: date,
                weight: expectedWeight,
                upper: expectedWeight + errorMargin,
                lower: expectedWeight - errorMargin
            });
        }
        return points;
    },

    _normalCdf(z) {
        // Abramowitz-Stegun approximation; precise enough for UI confidence display.
        const sign = z < 0 ? -1 : 1;
        const x = Math.abs(z) / Math.sqrt(2);
        const t = 1 / (1 + 0.3275911 * x);
        const a1 = 0.254829592;
        const a2 = -0.284496736;
        const a3 = 1.421413741;
        const a4 = -1.453152027;
        const a5 = 1.061405429;
        const erf =
            1 -
            (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) *
            Math.exp(-x * x);
        const erfSigned = sign * erf;
        return 0.5 * (1 + erfSigned);
    },

    _calculateGoalConfidence(state, displayStats) {
        const goal = Selectors.selectGoal(state);
        const goalAchievedDate = state.goalAchievedDate;

        const referenceWeight = displayStats.currentSma ?? displayStats.currentWeight;
        const currentRate = displayStats.currentWeeklyRate;
        const requiredRate = displayStats.requiredRateForGoal;
        const volatility = displayStats.rollingVolatility ?? displayStats.volatility ?? 0.25;

        if (goalAchievedDate instanceof Date) {
            return {
                scorePct: 100,
                label: 'Achieved',
                currentRate,
                requiredRate: null,
                uncertaintyKgWeek: null,
            };
        }

        if (
            !goal ||
            goal.weight == null ||
            !(goal.date instanceof Date) ||
            referenceWeight == null ||
            currentRate == null ||
            requiredRate == null
        ) {
            return null;
        }

        // Convert day-level volatility in kg into uncertainty of weekly rate estimate.
        const uncertaintyKgWeek = Math.max(0.05, volatility * Math.sqrt(7) * 0.6);

        // Probability that the "realized rate" is sufficient to hit the goal date.
        const goalIsLoss = goal.weight < referenceWeight;
        const z = (requiredRate - currentRate) / uncertaintyKgWeek;
        const pHit = goalIsLoss
            ? this._normalCdf(z) // P(rate <= requiredRate)
            : 1 - this._normalCdf(z); // P(rate >= requiredRate)

        const scorePct = Math.max(0, Math.min(100, Math.round(pHit * 100)));
        const label = scorePct >= 80 ? 'High' : scorePct >= 55 ? 'Moderate' : 'Low';

        return {
            scorePct,
            label,
            currentRate,
            requiredRate,
            uncertaintyKgWeek,
        };
    },

    _buildGoalGuardrails(state, displayStats, confidence) {
        const goal = Selectors.selectGoal(state);
        const currentWeight = displayStats.currentSma ?? displayStats.currentWeight;
        const currentRate = displayStats.currentWeeklyRate;
        const requiredRate = displayStats.requiredRateForGoal;
        if (!goal || goal.weight == null || !(goal.date instanceof Date) || currentWeight == null) return null;

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const targetDate = new Date(goal.date);
        targetDate.setHours(0, 0, 0, 0);
        const daysLeft = Math.max(0, Math.ceil((targetDate - today) / (1000 * 60 * 60 * 24)));
        const kgRemaining = goal.weight - currentWeight;
        const directionLabel = kgRemaining < 0 ? 'loss' : 'gain';

        const items = [];
        if (requiredRate != null && Math.abs(requiredRate) > 1.0) {
            items.push(`Required ${directionLabel} pace (${Math.abs(requiredRate).toFixed(2)} kg/wk) is very aggressive — consider extending the deadline.`);
        }
        if (currentRate != null && requiredRate != null && Math.sign(currentRate) !== Math.sign(requiredRate) && Math.abs(kgRemaining) > 0.6) {
            items.push(`You are currently trending away from the target direction. Shift intake to reverse trend before tightening timeline.`);
        }
        if (confidence && confidence.scorePct < 55) {
            items.push(`Confidence is low (${confidence.scorePct}%). A safer plan: reduce target pace and re-check after 10-14 days of consistent logging.`);
        }
        if (daysLeft > 0 && daysLeft <= 14 && Math.abs(kgRemaining) > 0.4) {
            items.push(`Only ${daysLeft} days remain with ${Math.abs(kgRemaining).toFixed(1)} kg to go. Prioritize consistency over aggressive changes.`);
        }
        if (!items.length) {
            items.push('Trajectory is broadly on track. Keep calories and weigh-ins consistent to maintain confidence.');
        }

        return { items, daysLeft, kgRemaining };
    },

    _buildGoalActions(state, displayStats) {
        const goal = Selectors.selectGoal(state);
        const currentWeight = displayStats.currentSma ?? displayStats.currentWeight;
        const currentRate = displayStats.currentWeeklyRate;
        if (!goal || goal.weight == null || !(goal.date instanceof Date) || currentWeight == null) {
            return [];
        }

        const actions = [];
        actions.push({
            key: 'extend-2-weeks',
            label: '+2 weeks',
            title: 'Extend the current goal deadline by 2 weeks',
            apply: () => ({
                ...goal,
                date: d3.timeDay.offset(goal.date, 14),
            }),
        });

        const weightDelta = goal.weight - currentWeight;
        const direction = weightDelta < 0 ? -1 : 1;
        const saferRate = direction < 0 ? -0.5 : 0.25;
        const saferWeeks = Math.max(1, Math.ceil(Math.abs(weightDelta) / Math.max(Math.abs(saferRate), 0.01)));
        actions.push({
            key: 'safer-pace',
            label: 'Safer pace',
            title: 'Move the goal to a more sustainable target pace',
            apply: () => ({
                ...goal,
                date: d3.timeDay.offset(new Date(), saferWeeks * 7),
                targetRate: saferRate,
            }),
        });

        if (currentRate != null && Math.abs(currentRate) >= 0.05 && Math.sign(currentRate) === Math.sign(direction)) {
            const trendWeeks = Math.max(1, Math.ceil(Math.abs(weightDelta) / Math.abs(currentRate)));
            actions.push({
                key: 'match-trend',
                label: 'Match trend',
                title: 'Update the deadline to match your current observed trend',
                apply: () => ({
                    ...goal,
                    date: d3.timeDay.offset(new Date(), trendWeeks * 7),
                    targetRate: currentRate,
                }),
            });
        }

        return actions;
    },

    _applyGoalAction(actionFactory) {
        const goalPatch = actionFactory?.();
        if (!goalPatch) return;
        StateManager.dispatch({
            type: ActionTypes.SET_GOAL,
            payload: goalPatch,
        });
        GoalManager.save();
        StrategyService.syncFromGoal(goalPatch);
        Utils.showStatusMessage(
            `Goal updated to ${goalPatch.weight?.toFixed?.(1) ?? goalPatch.weight} kg by ${Utils.formatDateDMY(goalPatch.date)}`,
            'success',
            1800,
        );
    },

    _render() {
        if (!this._container) return;

        const state = StateManager.getState();
        const displayStats = state.displayStats || {};
        const currentWeight = displayStats.currentWeight;
        const confidence = this._calculateGoalConfidence(state, displayStats);
        const guardrails = this._buildGoalGuardrails(state, displayStats, confidence);
        const quickActions = this._buildGoalActions(state, displayStats);

        if (!currentWeight) {
            this._container.innerHTML = `
                <div class="empty-state-message">
                    <p>No weight data</p>
                    <small>Available for projection</small>
                </div>
            `;
            return;
        }

        this._container.innerHTML = `
            ${confidence ? `
                <div class="goal-confidence-meter">
                    <div class="gcm-header">
                        <span class="gcm-title">Goal Confidence</span>
                        <span class="gcm-badge gcm-${confidence.label.toLowerCase()}">${confidence.scorePct}% ${confidence.label}</span>
                    </div>
                    <div class="gcm-bar">
                        <div class="gcm-fill gcm-${confidence.label.toLowerCase()}" style="width:${confidence.scorePct}%"></div>
                    </div>
                    <div class="gcm-details">
                        <span>Current: ${confidence.currentRate != null ? `${confidence.currentRate > 0 ? '+' : ''}${confidence.currentRate.toFixed(2)} kg/wk` : 'N/A'}</span>
                        <span>Required: ${confidence.requiredRate != null ? `${confidence.requiredRate > 0 ? '+' : ''}${confidence.requiredRate.toFixed(2)} kg/wk` : 'N/A'}</span>
                    </div>
                </div>
            ` : ''}
            ${guardrails ? `
                <div class="goal-guardrails">
                    <div class="gg-title">Trajectory Guardrails</div>
                    <div class="gg-meta">
                        <span>${guardrails.daysLeft} days left</span>
                        <span>${Math.abs(guardrails.kgRemaining).toFixed(1)} kg to target</span>
                    </div>
                    <ul class="gg-list">
                        ${guardrails.items.map((item) => `<li>${item}</li>`).join('')}
                    </ul>
                </div>
            ` : ''}
            ${quickActions.length ? `
                <div class="goal-quick-actions">
                    ${quickActions.map((action) => `
                        <button type="button" class="goal-action-btn" data-goal-action="${action.key}" title="${action.title}">
                            ${action.label}
                        </button>
                    `).join('')}
                </div>
            ` : ''}
        `;

        this._container.querySelectorAll('[data-goal-action]').forEach((button) => {
            button.addEventListener('click', () => {
                const action = quickActions.find((item) => item.key === button.dataset.goalAction);
                if (action) this._applyGoalAction(action.apply);
            });
        });
    },

    _renderChart() {}
};
