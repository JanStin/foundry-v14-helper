import { afterEach, expect, it, vi } from "vitest";
import { attackHits, leavesReach, occupiedDistance, opportunityChoices, ReactionOffers } from "../../src/integrations/dnd5e/reaction-offers.js";

afterEach(() => vi.unstubAllGlobals());

it("использует итог, КД, критическое попадание и критический промах", () => {
  expect(attackHits(14, 15)).toBe(false);
  expect(attackHits(15, 15)).toBe(true);
  expect(attackHits(22, 15, false, true)).toBe(false);
  expect(attackHits(14, 15, true)).toBe(true);
  expect(attackHits(22, null)).toBe(false);
});

it("распознаёт выход с промежуточной точки пути и исключает телепортацию", () => {
  expect(leavesReach([10, 5, 10], 5, false)).toBe(true);
  expect(leavesReach([10, 5], 5, false)).toBe(false);
  expect(leavesReach([5, 10], 5, true)).toBe(false);
});

it("предлагает безоружный удар без черт или оружия", () => {
  expect(opportunityChoices({ items: { contents: [] } }, [5, 10], "Безоружный удар"))
    .toEqual([{ uuid: "unarmed", label: "Безоружный удар" }]);
  expect(opportunityChoices({ items: { contents: [] } }, [10, 15], "Безоружный удар")).toEqual([]);
});

it("выбирает экипированные атаки и добавляет заклинание только с чертой", () => {
  type Item = Parameters<typeof opportunityChoices>[0]["items"]["contents"][number];
  const attack = (uuid: string, type: string) => ({
    uuid, name: uuid, type: "attack", canUse: true, attack: { type: { value: type } },
  });
  const inventory = [
    { type: "weapon", system: { equipped: true, range: { reach: 10 }, activities: { contents: [
      attack("polearm", "melee"), { ...attack("athletics", "melee"), type: "check" },
    ] } } },
    { type: "weapon", system: { equipped: false, activities: { contents: [attack("dagger", "melee")] } } },
    { type: "weapon", system: { equipped: true, activities: { contents: [attack("bow", "ranged")] } } },
    { type: "spell", system: { activities: { contents: [{
      ...attack("spell", "ranged"), activation: { type: "action" }, range: { value: 60 },
      target: { affects: { count: "1", type: "creature" } },
    }] } } },
  ] as unknown as Item[];
  const actor = { items: { contents: inventory } };
  const spellActivities = inventory[3]!.system.activities.contents;
  const spellAttack = spellActivities[0]!;
  for (const type of ["check", "utility", "save", "heal"]) {
    spellActivities.push({ ...spellAttack, uuid: type, type });
  }
  expect(opportunityChoices(actor, [5, 10, 15], "Удар").map(choice => choice.uuid)).toEqual(["polearm", "unarmed"]);
  inventory.push({ type: "feat", system: { identifier: "war-caster", activities: { contents: [] } } });
  expect(opportunityChoices(actor, [5, 10, 15], "Удар").map(choice => choice.uuid)).toEqual(["polearm", "unarmed", "spell"]);
});

it("предлагает Щит только владельцу цели при попадании и свободной реакции", async () => {
  const callbacks = new Map<string, (...args: unknown[]) => void>();
  const emit = vi.fn();
  const gm = { id: "gm", active: true, isGM: true };
  const owner = { id: "owner", active: true, isGM: false };
  const attacker = { uuid: "attacker" };
  const defended = {
    uuid: "defender", name: "Элиза", getFlag: vi.fn(),
    system: { attributes: { ac: { value: 15 } } },
    testUserPermission: (user: { id: string }) => user.id === owner.id,
    items: { contents: [{
      type: "spell", system: { identifier: "shield", activities: { contents: [{
        uuid: "shield", item: { name: "Shield" }, name: "Cast", canUse: true, activation: { type: "reaction" },
        get actor() { return defended; },
      }] } },
    }] },
  };
  const turns = [{ actor: attacker, token: { id: "goblin", uuid: "source", name: "Гоблин", actor: attacker } },
    { actor: defended, token: { uuid: "target", actor: defended } }];
  vi.stubGlobal("Hooks", { on: (name: string, cb: (...args: unknown[]) => void) => callbacks.set(name, cb) });
  vi.stubGlobal("document", { createElement: () => ({ textContent: "", outerHTML: "<p>Shield</p>", append: vi.fn() }) });
  vi.stubGlobal("foundry", { utils: { randomID: () => "test-offer" } });
  vi.stubGlobal("game", {
    user: gm, users: { contents: [gm, owner], activeGM: gm },
    combat: { id: "fight", started: true, round: 1, turn: 0, turns },
    socket: { on: vi.fn(), emit },
    i18n: { format: () => "Shield" },
  });
  new ReactionOffers().enable();
  const hook = callbacks.get("createChatMessage")!;
  const attack = (total: number, isCritical = false, isFumble = false) => hook({
    type: "attack", speaker: { token: "goblin" }, rolls: [{ total, isCritical, isFumble }],
    system: { targets: [{ token: "target", ac: null }] }, getFlag: () => undefined,
  });
  attack(14);
  attack(20);
  attack(28);
  attack(18, true);
  attack(15, false, true);
  expect(emit).not.toHaveBeenCalled();
  attack(15);
  attack(19);
  expect(emit).toHaveBeenCalledTimes(2);
  expect(emit).toHaveBeenCalledWith("module.foundry-v14-helper", expect.objectContaining({
    recipient: "owner", labels: expect.objectContaining({ action: "Shield" }),
  }));
  defended.getFlag.mockReturnValue({ combat: "fight", round: 1 });
  attack(17);
  expect(emit).toHaveBeenCalledTimes(2);
});

it("показывает окно только получателю и запускает реакцию после подтверждения", async () => {
  const callbacks = new Map<string, (...args: unknown[]) => void>();
  const socket = new Map<string, (...args: unknown[]) => void>();
  type RenderOptions = { render(event: unknown, dialog: { close(): Promise<void> }): void };
  const confirm = vi.fn(async (_options: RenderOptions) => true);
  const use = vi.fn(async () => ({}));
  const actor = { uuid: "defender", getFlag: vi.fn(), testUserPermission: () => true };
  vi.stubGlobal("Hooks", { on: (name: string, cb: (...args: unknown[]) => void) => callbacks.set(name, cb) });
  vi.stubGlobal("document", { createElement: () => ({ textContent: "", outerHTML: "<p>Shield</p>", append: vi.fn() }) });
  vi.stubGlobal("foundry", { applications: { api: { DialogV2: { confirm } } } });
  vi.stubGlobal("fromUuid", async () => ({ actor, canUse: true, item: { system: { identifier: "shield" } }, use }));
  vi.stubGlobal("game", {
    user: { id: "owner" }, users: {},
    socket: { on: (name: string, cb: (...args: unknown[]) => void) => socket.set(name, cb) },
    combat: { id: "fight", started: true, round: 1, turn: 0, turns: [{ token: {
      uuid: "source", actor: { uuid: "attacker" },
    } }, { actor }] },
    i18n: { format: () => "Shield", localize: (key: string) => key },
  });
  new ReactionOffers().enable();
  const hook = socket.get("module.foundry-v14-helper")!;
  const offer = (recipient: string) => hook({ id: recipient,
    recipient, activity: "shield", target: "source", combat: "fight", round: 1, turn: 0,
    labels: { actor: "Элиза", action: "Щит", target: "Гоблин" },
  });
  offer("other");
  expect(confirm).not.toHaveBeenCalled();
  offer("owner");
  offer("owner");
  await vi.waitFor(() => expect(use).toHaveBeenCalledOnce());
  expect(confirm).toHaveBeenCalledOnce();
  const close = vi.fn<() => Promise<void>>();
  confirm.mockImplementationOnce(options => new Promise(resolve => {
    close.mockImplementation(async () => { resolve(false); });
    options.render({}, { close });
  }));
  hook({ id: "pending", recipient: "owner", activity: "shield", target: "source", combat: "fight", round: 1, turn: 0,
    labels: { actor: "Элиза", action: "Щит", target: "Гоблин" } });
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  (globalThis as unknown as { game: { combat: { turn: number } } }).game.combat.turn++;
  callbacks.get("updateCombat")!();
  expect(close).toHaveBeenCalledOnce();
  expect(use).toHaveBeenCalledOnce();
});

it("измеряет дистанцию до ближайшей занятой клетки крупного токена", () => {
  const large = [{ x: 5, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 5 }];
  const measure = (a: { x: number }, b: { x: number }) => Math.abs(a.x - b.x);
  expect(occupiedDistance(large, [{ x: 0, y: 0 }], measure)).toBe(5);
  expect(occupiedDistance(large, [{ x: -10, y: 0 }], measure)).toBe(15);
});

it.each([
  { result: "критическое попадание", roll: { total: 12, isCritical: true }, damage: true },
  { result: "обычное попадание", roll: { total: 15, isCritical: false }, damage: true },
  { result: "промах", roll: { total: 14, isCritical: false }, damage: false },
  { result: "отмена броска атаки", roll: null, damage: false },
])("создаёт два предложения и учитывает результат первой атаки: $result", async ({ roll, damage }) => {
  const hooks = new Map<string, (...args: unknown[]) => void>();
  const confirm = vi.fn(async () => false);
  const gm = { id: "gm", active: true, isGM: true };
  const character = (name: string, x: number, disposition = -1) => {
    const actor = {
      uuid: `Actor.${name}`, name, getFlag: vi.fn(), statuses: new Set(), system: { attributes: { ac: { value: 15 } } },
      testUserPermission: () => true, items: { contents: [] },
    };
    return { actor, token: {
      uuid: `Token.${name}`, name, actor, disposition, x, y: 0, object: {}, parent: { id: "scene" },
      getCenterPoint: (position = { x, y: 0 }) => position,
      getOccupiedGridSpaceOffsets: (position = { x }) => [{ i: 0, j: position.x }],
    } };
  };
  const mover = character("Мия", 0, 1);
  const ally = character("Элиза", 5, 1);
  const monster = character("Аллозавр", 5);
  const mage = character("Маг", 5);
  const bite = {
    uuid: "Activity.bite", type: "attack", name: "Укус", actor: monster.actor,
    canUse: true, attack: { type: { value: "melee" } },
    rollAttack: vi.fn(async () => roll ? [{ ...roll, options: { ability: "str" } }] : null),
    rollDamage: vi.fn(async () => []),
  };
  const spend = vi.fn(async () => undefined);
  Object.assign(monster.actor, {
    setFlag: spend, items: { contents: [{ type: "weapon", system: { activities: { contents: [bite] } } }] },
  });
  vi.stubGlobal("fromUuid", async (uuid: string) => uuid === bite.uuid ? bite : null);
  confirm.mockResolvedValueOnce(true);
  vi.stubGlobal("Hooks", { on: (name: string, cb: (...args: unknown[]) => void) => hooks.set(name, cb) });
  vi.stubGlobal("foundry", { utils: { randomID: () => "id" }, applications: { api: { DialogV2: { confirm } } } });
  vi.stubGlobal("document", { createElement: () => ({ textContent: "", outerHTML: "", append: vi.fn() }) });
  vi.stubGlobal("CONFIG", {
    Token: { movement: { actions: { blink: { teleport: true } } } },
    Canvas: { polygonBackends: { sight: { testCollision: () => false } } },
  });
  vi.stubGlobal("canvas", { grid: {
    getCenterPoint: ({ j }: { j: number }) => ({ x: j, y: 0 }),
    measurePath: ([a, b]: { x: number }[]) => ({ distance: Math.abs(a!.x - b!.x) }),
  } });
  vi.stubGlobal("game", {
    user: gm, users: { contents: [gm], activeGM: gm }, socket: { on: vi.fn() },
    combat: { id: "fight", scene: { id: "scene" }, started: true, round: 1, turn: 0, turns: [mover, ally, monster, mage] },
    i18n: { format: (_key: string, data: { actor: string }) => data.actor, localize: (key: string) => key },
  });
  new ReactionOffers().enable();
  const move = hooks.get("moveToken")!;
  const movement = { id: "walk", origin: { x: 0, y: 0 }, destination: { x: -10, y: 0 } };
  move(mover.token, movement);
  move(mover.token, movement);
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  expect(bite.rollAttack).toHaveBeenCalledOnce();
  if (damage) {
    expect(bite.rollDamage).toHaveBeenCalledWith(expect.objectContaining({ isCritical: roll!.isCritical, ability: "str" }),
      expect.objectContaining({ configure: true }), expect.objectContaining({ data: { system: {
        targets: [{ actor: mover.actor.uuid, token: mover.token.uuid, name: mover.token.name }],
      } } }));
  } else expect(bite.rollDamage).not.toHaveBeenCalled();
  if (roll) expect(spend).toHaveBeenCalledWith("foundry-v14-helper", "reactionAvailableRound", { combat: "fight", round: 1 });
  else expect(spend).not.toHaveBeenCalled();
  move(mover.token, { ...movement, id: "blink", passed: { waypoints: [{ action: "blink" }] } });
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("после публичного применения заклинания предлагает Контрзаклинание владельцу видящего персонажа", async () => {
  const hooks = new Map<string, (...args: unknown[]) => void>();
  const emit = vi.fn();
  const gm = { id: "gm", active: true, isGM: true };
  const owner = { id: "gumbert", active: true, isGM: false };
  const caster = { uuid: "Actor.mage", statuses: new Set() };
  const defender = {
    uuid: "Actor.eliza", name: "Элиза", statuses: new Set(), getFlag: vi.fn(),
    testUserPermission: (user: { id: string }) => user.id === owner.id,
    items: { contents: [{ type: "spell", system: {
      identifier: "counterspell", activities: { contents: [{
        uuid: "counterspell", item: { name: "Контрзаклинание" }, name: "Испытание", canUse: true, activation: { type: "reaction" },
      }] },
    } }] },
  };
  const token = (x: number, disposition: number, actor: object) => ({
    actor, disposition, name: String(x), uuid: String(x), object: {}, getCenterPoint: () => ({ x, y: 0 }),
  });
  const turns = [{ actor: caster, token: token(0, -1, caster) }, { actor: defender, token: token(15, 1, defender) }];
  vi.stubGlobal("Hooks", { on: (name: string, cb: (...args: unknown[]) => void) => hooks.set(name, cb) });
  vi.stubGlobal("foundry", { utils: { randomID: () => "offer" } });
  vi.stubGlobal("fromUuid", async () => ({ actor: caster, system: { properties: new Set(["vocal"]) } }));
  vi.stubGlobal("CONFIG", { Canvas: { polygonBackends: { sight: { testCollision: () => false } } } });
  vi.stubGlobal("canvas", { grid: {
    isGridless: true, measurePath: ([a, b]: { x: number }[]) => ({ distance: Math.abs(a!.x - b!.x) }),
  } });
  vi.stubGlobal("game", {
    user: gm, users: { contents: [gm, owner], activeGM: gm }, socket: { on: vi.fn(), emit },
    combat: { id: "fight", scene: { id: "scene" }, started: true, round: 1, turn: 0, turns },
  });
  new ReactionOffers().enable();
  const onChat = hooks.get("createChatMessage")!;
  const usage = { type: "usage", speaker: { scene: "scene" }, system: { item: { type: "spell", uuid: "mage-hand" } } };
  onChat({ ...usage, blind: true });
  expect(emit).not.toHaveBeenCalled();
  onChat(usage);
  await vi.waitFor(() => expect(emit).toHaveBeenCalledWith("module.foundry-v14-helper", expect.objectContaining({
    recipient: owner.id, activity: "counterspell",
  })));
  expect(emit).toHaveBeenCalledOnce();
});
