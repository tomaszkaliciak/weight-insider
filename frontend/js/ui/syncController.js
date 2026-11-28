// js/ui/syncController.js
// Handles triggering on-demand sync with Fitatu and Health Connect,
// and displaying the last sync timestamp and status.

import { StateManager } from "../core/stateManager.js";
import { DataService } from "../core/dataService.js";
import { ManualEntryService } from "../core/manualEntryService.js";
import { SettingsPanel } from "./settingsPanel.js";
import { Utils } from "../core/utils.js";
import { DomainManager } from "../core/domainManager.js";
import { ChartInteractions } from "../interactions/chartInteractions.js";

let _btn = null;
let _indicator = null;
let _lastSyncData = null;
let _isSyncing = false;
let _timer = null;
let _lastCheckAt = Date.now();
const STALE_SYNC_MS = 24 * 3600 * 1000;
const AUTO_CHECK_INTERVAL_MS = 15 * 60 * 1000;

function formatRelativeTime(dateInput) {
  if (!dateInput) return "—";
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(date.getTime())) return "—";

  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 0) return "Just now";
  if (diffSec < 45) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return Utils.formatDateShort(date);
}

function updateDisplay() {
  if (!_indicator) return;

  if (_isSyncing) {
    _indicator.textContent = "Syncing...";
    _indicator.title = "Synchronizing latest data with Fitatu and Drive...";
    return;
  }

  if (!_lastSyncData || !_lastSyncData.timestamp) {
    _indicator.textContent = "Synced: —";
    _indicator.title = "No sync information recorded yet";
    return;
  }

  const rel = formatRelativeTime(_lastSyncData.timestamp);
  const tsMs = new Date(_lastSyncData.timestamp).getTime();
  const isStale = Number.isFinite(tsMs) && Date.now() - tsMs > STALE_SYNC_MS;
  _indicator.textContent = isStale ? `Synced ${rel} · stale` : `Synced ${rel}`;
  _indicator.classList.toggle("sync-last-indicator--stale", isStale);

  const lines = [`Last sync: ${new Date(_lastSyncData.timestamp).toLocaleString()}`];
  if (_lastSyncData.driveStatus) {
    const driveLabel = _lastSyncData.driveStatus === "cached" ? "Cached (unmodified)" : "Updated";
    lines.push(`Drive backup: ${driveLabel}`);
  }
  if (_lastSyncData.latestWeightDay && _lastSyncData.latestWeight) {
    lines.push(`Latest weight: ${_lastSyncData.latestWeight} kg (${_lastSyncData.latestWeightDay})`);
  }
  if (_lastSyncData.latestIntakeDay && _lastSyncData.latestIntake) {
    lines.push(`Latest intake: ${_lastSyncData.latestIntake} kcal (${_lastSyncData.latestIntakeDay})`);
  }
  _indicator.title = lines.join("\n");
}

function getSyncHeaders() {
  const headers = { "Content-Type": "application/json" };
  const token = (localStorage.getItem("weightInsider_syncToken") || "").trim();
  if (token) {
    headers["X-Sync-Token"] = token;
  }
  return headers;
}

async function triggerSync() {
  if (_isSyncing) return;

  _isSyncing = true;
  if (_btn) {
    _btn.classList.add("is-syncing");
    _btn.disabled = true;
  }
  updateDisplay();

  try {
    const response = await fetch("/api/sync", {
      method: "POST",
      headers: getSyncHeaders(),
    });

    let result = null;
    try {
      result = await response.json();
    } catch {
      // response might not be JSON if server 404s
    }

    if (response.status === 401) {
      throw new Error("Unauthorized (401). Sync token is missing or invalid. Set it in Settings > Data.");
    }
    if (response.status === 404) {
      throw new Error("Endpoint /api/sync not found (404). Ensure sync-server is running and Nginx is proxying /api/.");
    }
    if (response.status === 429) {
      throw new Error("Sync was performed recently. Please wait 20 seconds before retrying.");
    }

    if (!response.ok || !result?.success) {
      const errMsg = result?.error || result?.details || `HTTP ${response.status}`;
      throw new Error(errMsg);
    }

    Utils.showStatusMessage("Sync completed! Loading latest data...", "success", 3000);

    // Re-fetch and reprocess data into StateManager and MasterUpdater
    const fetchedRaw = await DataService.fetchData();
    const rawDataObjects = ManualEntryService.mergeInto(fetchedRaw);
    const mergedData = DataService.mergeRawData(rawDataObjects);

    // Update last sync state from newly saved data
    if (result.lastSync) {
      _lastSyncData = result.lastSync;
    } else if (fetchedRaw.lastSync) {
      _lastSyncData = fetchedRaw.lastSync;
    }

    // Refresh UI without page reload and re-initialize chart domains to include new date
    SettingsPanel.reprocessFromMerged(mergedData, rawDataObjects);
    DomainManager.initializeDomains(StateManager.getState());
    ChartInteractions.syncBrushAndZoomToFocus();
    Utils.showStatusMessage("Dashboard updated with latest records.", "success", 2500);
  } catch (err) {
    console.warn("[SyncController] Sync error:", err);
    if (err.message?.includes("Failed to fetch")) {
      Utils.showStatusMessage(
        "Sync server unreachable. Ensure the backend daemon or dev server is running.",
        "warn",
        6000,
      );
    } else {
      Utils.showStatusMessage(`Sync failed: ${err.message}`, "error", 7000);
    }
  } finally {
    _isSyncing = false;
    if (_btn) {
      _btn.classList.remove("is-syncing");
      _btn.disabled = false;
    }
    updateDisplay();
  }
}

async function checkSyncStatus() {
  try {
    const res = await fetch("/api/sync/status", {
      headers: getSyncHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.lastSync) {
        const prevTs = _lastSyncData?.timestamp;
        const nextTs = data.lastSync.timestamp;
        _lastSyncData = data.lastSync;
        updateDisplay();
        if (prevTs && nextTs && nextTs !== prevTs) {
          await reloadAppData();
        }
      }
    }
  } catch {
    // If status endpoint isn't available, rely on data.json lastSync field
  }
}

async function reloadAppData() {
  try {
    const fetchedRaw = await DataService.fetchData();
    const rawDataObjects = ManualEntryService.mergeInto(fetchedRaw);
    const mergedData = DataService.mergeRawData(rawDataObjects);
    SettingsPanel.reprocessFromMerged(mergedData, rawDataObjects);
    if (fetchedRaw?.lastSync) {
      _lastSyncData = fetchedRaw.lastSync;
      updateDisplay();
    }
  } catch (err) {
    console.warn("[SyncController] Silent data refresh skipped:", err);
  }
}

export const SyncController = {
  init() {
    _btn = document.getElementById("sync-now-btn");
    _indicator = document.getElementById("sync-last-indicator");

    if (_btn) {
      _btn.addEventListener("click", () => {
        triggerSync();
      });
    }

    // Subscribe to state to catch initial lastSync if present
    StateManager.subscribeToSpecificEvent("SET_INITIAL_DATA", (state) => {
      const raw = state?.rawDataObjects || state?.rawData;
      if (raw && raw.lastSync) {
        _lastSyncData = raw.lastSync;
        updateDisplay();
      }
    });

    // Check sync status from endpoint or current raw data
    checkSyncStatus();

    // Refresh silently when returning to tab after >= 15 minutes
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && Date.now() - _lastCheckAt >= AUTO_CHECK_INTERVAL_MS) {
        _lastCheckAt = Date.now();
        checkSyncStatus();
      }
    });

    // Ticker to update relative time ("5m ago" -> "6m ago")
    if (_timer) clearInterval(_timer);
    _timer = setInterval(updateDisplay, 60000);
  },

  triggerSync,

  setLastSync(data) {
    _lastSyncData = data;
    updateDisplay();
  },

  getLastSync() {
    return _lastSyncData;
  },
};
