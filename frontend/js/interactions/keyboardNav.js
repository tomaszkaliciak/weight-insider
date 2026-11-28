// js/interactions/keyboardNav.js
// Keyboard navigation for tabs and collapsible cards

import { WorkspaceTabs } from '../ui/workspaceTabs.js';

/**
 * KeyboardNav handles keyboard shortcuts:
 * - 1 / 2 / 3 to switch workspace tabs
 * - F to toggle fullscreen chart
 */
export const KeyboardNav = {
    _tabOrder: ['overview', 'nutrition', 'analytics'],
    _initialized: false,

    init() {
        if (this._initialized) return;

        document.addEventListener('keydown', (e) => this._handleKeyDown(e));
        this._setupFullscreenButton();

        this._initialized = true;
    },

    _handleKeyDown(e) {
        // Ignore if typing in an input or textarea
        const activeEl = document.activeElement;
        if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT')) {
            return;
        }

        switch (e.key) {
            case 'Escape':
                if (document.fullscreenElement) {
                    document.exitFullscreen();
                    e.preventDefault();
                }
                break;

            case '1':
            case '2':
            case '3':
                if (!e.ctrlKey && !e.altKey && !e.metaKey) {
                    const tabIndex = parseInt(e.key, 10) - 1;
                    if (tabIndex < this._tabOrder.length) {
                        WorkspaceTabs.setTab(this._tabOrder[tabIndex]);
                    }
                }
                break;

            case 'f':
            case 'F':
                if (!e.ctrlKey && !e.altKey && !e.metaKey) {
                    this._toggleFullscreen();
                    e.preventDefault();
                }
                break;
        }
    },

    _navigateTabs(direction) {
        const active = WorkspaceTabs.getActiveTab();
        const currentIndex = this._tabOrder.indexOf(active);
        if (currentIndex === -1) return;
        const newIndex = (currentIndex + direction + this._tabOrder.length) % this._tabOrder.length;
        WorkspaceTabs.setTab(this._tabOrder[newIndex]);
    },

    _toggleFullscreen() {
        const chartSection = document.querySelector('.chart-section');
        if (!chartSection) return;

        if (!document.fullscreenElement) {
            chartSection.requestFullscreen().catch(err => {
            });
        } else {
            document.exitFullscreen();
        }
    },

    _setupFullscreenButton() {
        const fullscreenBtn = document.getElementById('chart-fullscreen-btn');
        if (fullscreenBtn) {
            fullscreenBtn.addEventListener('click', () => this._toggleFullscreen());
        }
    }
};
