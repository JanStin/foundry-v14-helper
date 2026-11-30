import { afterEach, expect, it, vi } from "vitest";
import { reactionTurn, ReactionTracker } from "../../src/integrations/dnd5e/reaction-tracker.js";

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const actor = { uuid: "Actor.eliza", getFlag: vi.fn(), setFlag: vi.fn() };
  const activity = { actor, activation: { type: "reaction" } };
  return { actor, activity, combat: { id: "test", started: true, round: 1, turn: 0, turns: [{}, { actor }] } };
}

it("учитывает расход до начала хода персонажа и восстанавливает реакцию с началом хода", () => {
  const { actor, activity, combat } = setup();
  expect(reactionTurn(combat, activity)?.nextRound).toBe(1);
  actor.getFlag.mockReturnValue({ combat: "test", round: 1 });
  expect(reactionTurn(combat, activity)?.spent).toBe(true);
  combat.turn = 1;
  expect(reactionTurn(combat, activity)?.spent).toBe(false);
  actor.getFlag.mockReturnValue({ combat: "test", round: 2 });
  expect(reactionTurn(combat, activity)?.spent).toBe(true);
  combat.round = 2;
  combat.turn = 0;
  expect(reactionTurn(combat, activity)?.spent).toBe(true);
  combat.turn = 1;
  expect(reactionTurn(combat, activity)?.spent).toBe(false);
});

it("пропускает действия вне боя и обычные действия в бою", () => {
  const { activity, combat } = setup();
  expect(reactionTurn({ ...combat, started: false }, activity)).toBeUndefined();
  expect(reactionTurn(combat, { ...activity, activation: { type: "action" } })).toBeUndefined();
  expect(reactionTurn({ ...combat, turns: [] }, activity)).toBeUndefined();
});

it("при ручном применении расходует реакцию в бою сцены, даже если открыт другой бой", () => {
  const { activity, actor, combat } = setup();
  const hooks = new Map<string, (used: typeof activity) => unknown>();
  vi.stubGlobal("Hooks", { on: (name: string, callback: (a: typeof activity) => unknown) => hooks.set(name, callback) });
  vi.stubGlobal("game", {
    combat: { ...combat, id: "viewed", turns: [] },
    combats: { contents: [{ ...combat, isActive: true }] },
    i18n: { localize: (key: string) => key },
  });
  vi.stubGlobal("ui", { notifications: { warn: vi.fn() } });
  actor.setFlag.mockResolvedValue(undefined);
  new ReactionTracker().enable();
  const preUse = hooks.get("dnd5e.preUseActivity")!;
  expect(preUse(activity)).toBeUndefined();
  hooks.get("dnd5e.postUseActivity")!(activity);
  expect(actor.setFlag).toHaveBeenCalledWith("foundry-v14-helper", "reactionAvailableRound", { combat: "test", round: 1 });
  actor.getFlag.mockReturnValue({ combat: "test", round: 1 });
  expect(preUse(activity)).toBe(false);
});

it("в трекере показывает доступную и потраченную реакцию и убирает значок вне боя", () => {
  const { actor, combat } = setup();
  combat.turns[1] = { id: "fighter", actor } as typeof combat.turns[number];
  const hooks = new Map<string, (...args: unknown[]) => void>();
  let indicator: { title: string } | undefined;
  const icon = { className: "", title: "", setAttribute: vi.fn(), remove: () => { indicator = undefined; } };
  const row = {
    dataset: { combatantId: "fighter" },
    querySelector: (selector: string) => selector === ".fvh-reaction-status" ? indicator : {
      prepend: (element: typeof icon) => { indicator = element; },
    },
  };
  const html = { isConnected: true, querySelectorAll: () => [row] };
  vi.stubGlobal("Hooks", { on: (name: string, cb: (...args: unknown[]) => void) => hooks.set(name, cb) });
  vi.stubGlobal("game", { i18n: { localize: (key: string) => key } });
  vi.stubGlobal("document", { createElement: () => icon });
  new ReactionTracker().enable();
  hooks.get("renderCombatTracker")!({ viewed: combat }, html);
  expect(indicator?.title).toBe("FVH.ReactionAvailable");
  actor.getFlag.mockReturnValue({ combat: "test", round: 1 });
  hooks.get("updateActor")!();
  expect(indicator?.title).toBe("FVH.ReactionUsed");
  combat.turn = 1;
  hooks.get("updateCombat")!();
  expect(indicator?.title).toBe("FVH.ReactionAvailable");
  combat.started = false;
  hooks.get("updateCombat")!();
  expect(indicator).toBeUndefined();
});
