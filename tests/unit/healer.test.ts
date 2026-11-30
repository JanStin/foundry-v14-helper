import { afterEach, expect, it, vi } from "vitest";
import { applyHealingReroll } from "../../src/integrations/dnd5e/healer.js";
import { addBattleMedicDie, onBattleMedicUse, processBattleMedicApproval } from "../../src/integrations/dnd5e/battle-medic.js";

afterEach(() => vi.unstubAllGlobals());

function roll(type = "healing", modifiers: string[] = []) {
  return { options: { type }, dice: [{ modifiers }], resetFormula: vi.fn() };
}

it("добавляет однократный переброс только к костям подходящего лечения", () => {
  const healing = roll();
  const damage = roll("fire");
  const hasHealer = { items: [{ type: "feat", system: { identifier: "healer" } }] };
  const item = { actor: hasHealer, type: "spell", system: {} };
  for (let i = 0; i < 2; i++) applyHealingReroll([healing, damage], { subject: { type: "heal", item } }, {}, {});
  expect(healing.dice[0]?.modifiers).toEqual(["r=1"]);
  expect(healing.resetFormula).toHaveBeenCalled();
  expect(damage.dice[0]?.modifiers).toEqual([]);
  for (const excluded of [{ ...item, type: "consumable" }, { ...item, actor: { items: [] } }]) {
    const unmodified = roll();
    applyHealingReroll([unmodified], { subject: { type: "heal", item: excluded } }, {}, {});
    expect(unmodified.dice[0]?.modifiers).toEqual([]);
  }
});

function battle() {
  const gm = { id: "gm", active: true, isGM: true };
  const healer = { id: "healer", active: true, isGM: false, targets: new Set([{ document: { uuid: "token" } }]) };
  const owner = { id: "owner", active: true, isGM: false };
  const die = { value: 1, spent: 0, denomination: 8 };
  const target = {
    uuid: "targetActor",
    system: { isNPC: true, attributes: { hd: die } },
    testUserPermission: (user: typeof owner) => user.id === owner.id || user.isGM,
    update: vi.fn(async (data: Record<string, number>) => { die.spent = data["system.attributes.hd.spent"]!; }),
  };
  const kit = { system: { identifier: "healers-kit", uses: { value: 1 } } };
  const item = {
    uuid: "feat", type: "feat",
    system: { identifier: "healer", activities: new Map() },
    actor: {
      items: { get: (id: string) => id === "kit" ? kit : undefined, find: () => kit },
      testUserPermission: (user: typeof owner) => user.id === healer.id,
    },
  };
  const activity = {
    id: "medic", item, type: "heal",
    consumption: { targets: [{ type: "itemUses", target: "kit", value: "1" }] },
    use: vi.fn(async () => ({} as object | undefined)),
    rollDamage: vi.fn(async () => []),
  };
  item.system.activities.set(activity.id, activity);
  const flags = new Map<string, unknown>();
  const request = {
    id: "request", author: healer,
    getFlag: (_module: string, key: string) => flags.get(key),
    setFlag: vi.fn(async (_module: string, key: string, value: unknown) => { flags.set(key, value); }),
  };
  const game = { user: { ...healer }, users: { contents: [gm, healer, owner], activeGM: gm }, messages: new Map([[request.id, request]]) };
  const create = vi.fn();
  vi.stubGlobal("game", game);
  vi.stubGlobal("ChatMessage", { create });
  vi.stubGlobal("fromUuid", vi.fn(async uuid => uuid === "token"
    ? { documentName: "Token", uuid, name: "Цель", texture: { src: "target.webp" }, actor: target }
    : item));
  vi.stubGlobal("ui", { notifications: { warn: vi.fn() } });
  Object.assign(game, { i18n: { localize: (key: string) => key, format: (key: string) => key } });
  const approval = { ...request, author: owner as typeof healer, getFlag: () => request.id };
  return { activity, create, die, flags, game, gm, healer, approval, target };
}

it("расходует набор и кость один раз после подтверждения владельца, добавляя кость цели в формулу", async () => {
  const f = battle();
  expect(onBattleMedicUse(f.activity as unknown as Parameters<typeof onBattleMedicUse>[0])).toBe(false);
  await vi.waitFor(() => expect(f.create).toHaveBeenCalledOnce());
  expect(f.die.spent).toBe(0);
  expect(f.activity.use).not.toHaveBeenCalled();
  f.flags.set("battleMedicRequest", f.create.mock.calls[0]![0].flags["foundry-v14-helper"].battleMedicRequest);
  Object.assign(f.game, { user: f.gm });
  await processBattleMedicApproval({ ...f.approval, author: f.healer });
  expect(f.die.spent).toBe(0);
  await Promise.all([processBattleMedicApproval(f.approval), processBattleMedicApproval(f.approval)]);
  expect(f.die.spent).toBe(1);
  expect(f.activity.use).toHaveBeenCalledOnce();
  expect(f.activity.use).toHaveBeenCalledWith(expect.objectContaining({ consume: { resources: [0], spellSlot: false } }), { configure: false }, { create: false });
  expect(f.activity.rollDamage).toHaveBeenCalledWith(expect.objectContaining({ fvhHitDie: "d8" }), { configure: false }, {
    data: { system: { targets: [{ actor: "targetActor", token: "token", name: "Цель", img: "target.webp" }] } },
  });
  expect(f.flags.get("battleMedicStatus")).toBe("used");
  const config = { fvhHitDie: "d8", rolls: [{ parts: ["@prof"], options: {} }] };
  addBattleMedicDie(config);
  expect(config.rolls[0]).toEqual({ parts: ["1d8", "@prof"], options: { type: "healing", types: ["healing"] } });
});

it("возвращает кость и пропускает бросок, если штатный расход набора отменён", async () => {
  const f = battle();
  f.activity.use.mockResolvedValue(undefined);
  f.flags.set("battleMedicRequest", { item: "feat", activity: "medic", token: "token", owner: f.approval.author.id });
  Object.assign(f.game, { user: f.gm });
  await processBattleMedicApproval(f.approval);
  expect(f.target.update).toHaveBeenCalledTimes(2);
  expect(f.die.spent).toBe(0);
  expect(f.activity.rollDamage).not.toHaveBeenCalled();
});
