import { describe, it, expect } from "vitest";
import { parseQuickLogInput } from "../js/core/quickLogParser.js";
import { StateManager, ActionTypes } from "../js/core/stateManager.js";

describe("parseQuickLogInput", () => {
  const fixedNow = new Date(2026, 10, 28, 9, 0, 0); // 2026-11-28 local

  it("parses bare weight, calories, and context tag for today", () => {
    const parsed = parseQuickLogInput("73.8 2150 #sodium", { now: fixedNow });
    expect(parsed).toEqual({
      dateStr: "2026-11-28",
      weightKg: 73.8,
      calories: 2150,
      protein: null,
      carbs: null,
      fat: null,
      tags: ["High Sodium"],
      summary: "Log 2026-11-28: 73.8 kg · 2,150 kcal · #High Sodium",
    });
  });

  it("parses yesterday with explicit kcal and macro shorthand", () => {
    const parsed = parseQuickLogInput("yesterday 2200kcal 160p 210c 70f #refeed", {
      now: fixedNow,
    });
    expect(parsed.dateStr).toBe("2026-11-27");
    expect(parsed.weightKg).toBeNull();
    expect(parsed.calories).toBe(2200);
    expect(parsed.protein).toBe(160);
    expect(parsed.carbs).toBe(210);
    expect(parsed.fat).toBe(70);
    expect(parsed.tags).toEqual(["Refeed"]);
  });

  it("converts explicit lb weights to kg and handles bare lb unit mode", () => {
    const explicit = parseQuickLogInput("162lb 1900", { now: fixedNow });
    expect(explicit.weightKg).toBeCloseTo(73.48, 2);
    expect(explicit.calories).toBe(1900);

    const implicitLb = parseQuickLogInput("165 2000", { unit: "lb", now: fixedNow });
    expect(implicitLb.weightKg).toBeCloseTo(74.84, 2);
  });

  it("returns null for non-log command queries or empty strings", () => {
    expect(parseQuickLogInput("")).toBeNull();
    expect(parseQuickLogInput("switch to lab")).toBeNull();
    expect(parseQuickLogInput("yesterday")).toBeNull();
    expect(parseQuickLogInput("toggle grid lines")).toBeNull();
  });
});

describe("StateManager chartMode", () => {
  it("supports rate chart mode alongside weight, calories, and tdee", () => {
    StateManager.dispatch({ type: ActionTypes.SET_CHART_MODE, payload: "rate" });
    expect(StateManager.getState().chartMode).toBe("rate");

    StateManager.dispatch({ type: ActionTypes.SET_CHART_MODE, payload: "unknown" });
    expect(StateManager.getState().chartMode).toBe("weight");
  });
});
