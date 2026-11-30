import { localize, MODULE_ID, notifyError, runtime, type Data } from "../../core/foundry.js";
import { reactionTurn } from "./reaction-tracker.js";

type Turn = NonNullable<ReturnType<typeof reactionTurn>>;
type Actor = Turn["actor"] & {
  name: string;
  system?: { abilities?: { str?: { mod?: number } }; attributes?: { ac?: { value?: number }; prof?: number } };
  statuses: Set<string>;
  items: { contents: Item[] };
  testUserPermission(user: User, permission: string): boolean;
};
type User = { id: string; active: boolean; isGM: boolean; targets: Set<{ document: Token }> };
type Point = { x: number; y: number; elevation?: number };
type GridOffset = { i: number; j: number };
type Token = Point & {
  id: string; uuid: string; name: string; hidden: boolean; disposition: number; width: number; height: number;
  actor?: Actor; object?: { center: Point };
  parent?: { id: string };
  getCenterPoint(position?: Point): Point;
  getOccupiedGridSpaceOffsets(position?: Point): GridOffset[];
};
type Item = {
  name?: string;
  type: string;
  system: { identifier?: string; equipped?: boolean; properties?: Set<string>; range?: { reach?: number }; activities: { contents: Activity[] } };
};
type AttackRoll = {
  total: number; isCritical?: boolean; isFumble?: boolean;
  options?: { ability?: string; attackMode?: string };
};
type Activity = {
  uuid: string; name: string; actor: Actor; item: Item; type: string;
  activation?: { type?: string; value?: number };
  attack?: { type?: { value?: string } };
  range?: { value?: number | string; units?: string };
  target?: { template?: { type?: string }; affects?: { count?: string; type?: string } };
  canUse: boolean;
  use(config?: Data, dialog?: Data, message?: Data): Promise<{
    message?: { id: string; getAssociatedActivity(options: { scaled: boolean }): Activity | undefined };
  } | undefined>;
  rollAttack(config: Data, dialog: Data, message: Data): Promise<AttackRoll[] | null>;
  rollDamage(config: Data, dialog: Data, message: Data): Promise<unknown>;
};
type Combat = Omit<NonNullable<Parameters<typeof reactionTurn>[0]>, "turns"> & {
  isActive?: boolean;
  scene?: { id: string };
  turns: { actor?: Actor; token?: Token }[];
};
type Chat = {
  id: string;
  type?: string;
  speaker?: { scene?: string | null; token?: string | null; actor?: string | null };
  rolls?: { total: number; isCritical?: boolean; isFumble?: boolean }[];
  whisper?: string[];
  blind?: boolean;
  system?: { item?: { type?: string; uuid?: string }; targets?: { token: string; ac?: number | null }[] };
};
type Offer = {
  id: string;
  recipient: string; activity: string; target: string; combat: string; round: number; turn: number;
  opportunity: boolean;
  labels: { actor: string; action: string; target: string };
  choices?: AttackChoice[];
  defender?: string;
};
type AttackChoice = { uuid: string; label: string; spell?: boolean };
const unarmed = "unarmed";
const socketEvent = `module.${MODULE_ID}`;
const api = () => globalThis as unknown as {
  game: {
    combat?: Combat; combats?: { get(id: string): Combat | undefined; contents: Combat[] };
    user: User; users: { contents: User[]; activeGM?: User };
    socket: { on(event: string, fn: (offer: Offer) => void): void; off(event: string, fn: (offer: Offer) => void): void; emit(event: string, offer: Offer): void };
  };
  canvas?: { grid: {
    isGridless: boolean; getCenterPoint(offset: GridOffset): Point;
    measurePath(points: Point[]): { distance: number };
  } };
  CONFIG: {
    Canvas: { polygonBackends: { sight: { testCollision(a: Point, b: Point, options: Data): unknown } } };
    Token: { movement: { actions: Record<string, { teleport?: boolean }> } };
    Item: { documentClass: new (data: Data, options: { parent: Actor }) => Item };
  };
  foundry: {
    utils: { randomID(): string };
    applications: { api: { DialogV2: { confirm(options: Data): Promise<boolean> } } };
  };
  fromUuid(uuid: string): Promise<unknown>;
};

export function attackHits(total: number, ac: number | null, critical = false, fumble = false): boolean {
  return ac !== null && !fumble && (critical || total >= ac);
}

export function leavesReach(distances: number[], reach: number, teleport: boolean): boolean {
  return !teleport && distances.some((distance, index) => index > 0 && distances[index - 1]! <= reach && distance > reach);
}

function actorToken(combat: Combat, actor: Actor, speakerToken?: string | null): Token | undefined {
  const matches = combat.turns.filter(entry => entry.token?.actor?.uuid === actor.uuid);
  return (matches.find(entry => entry.token?.id === speakerToken) ?? matches[0])?.token;
}

function spell(actor: Actor, identifier: string): Activity | undefined {
  return actor.items.contents.find(item => item.type === "spell" && item.system.identifier === identifier)
    ?.system.activities.contents.find(activity => activity.canUse && activity.activation?.type === "reaction");
}

function hostile(a: Token, b: Token): boolean {
  return a.disposition * b.disposition < 0;
}

function center(token: Token): Point {
  return token.getCenterPoint();
}

export function occupiedDistance(
  a: Point[], b: Point[], measure: (a: Point, b: Point) => number,
): number {
  let minimum = Infinity;
  for (const from of a) for (const to of b) minimum = Math.min(minimum, measure(from, to));
  return minimum;
}

function tokenDistance(from: Token, to: Token, position?: Point): number {
  const grid = api().canvas?.grid;
  if (!grid || grid.isGridless) return distance(center(from), to.getCenterPoint(position));
  const first = Array.from(from.getOccupiedGridSpaceOffsets(), offset => ({ ...grid.getCenterPoint(offset), elevation: from.elevation }));
  const second = Array.from(to.getOccupiedGridSpaceOffsets(position), offset => ({
    ...grid.getCenterPoint(offset), elevation: position?.elevation ?? to.elevation,
  }));
  return occupiedDistance(first, second, distance);
}

function sceneCombat(scene: string | null | undefined): Combat | undefined {
  const { combat, combats } = api().game;
  const active = combats?.contents.find(entry => entry.isActive && entry.started
    && (!scene || !entry.scene || entry.scene.id === scene));
  if (active) return active;
  if (!scene || (combat?.started && combat.scene?.id === scene)) return combat ?? undefined;
  return combats?.contents.find(entry => entry.started && entry.scene?.id === scene);
}

function distance(a: Point, b: Point): number {
  const horizontal = api().canvas?.grid.measurePath([a, b]).distance ?? Infinity;
  return Math.max(horizontal, Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)));
}

function canSee(observer: Token, target: Token): boolean {
  return !target.hidden && !target.actor?.statuses.has("invisible") && !observer.actor?.statuses.has("blinded")
    && !!observer.object && !!target.object
    && !api().CONFIG.Canvas.polygonBackends.sight.testCollision(center(observer), center(target), { type: "sight", mode: "any" });
}

function availability(combat: Combat, activity: Activity) {
  return reactionTurn(combat, { actor: activity.actor, activation: { type: "reaction" } });
}

export function opportunityChoices(actor: Pick<Actor, "items">, distances: number[], label: string): AttackChoice[] {
  const choices: AttackChoice[] = [];
  const exits: number[] = [];
  for (const item of actor.items.contents) {
    const bareHands = item.system.identifier === "unarmed-strike";
    if (!bareHands && (item.type !== "weapon" || item.system.equipped === false)) continue;
    const reach = item.system.range?.reach || 5;
    const exit = distances.findIndex((distance, index) => index > 0 && distances[index - 1]! <= reach && distance > reach);
    if (exit < 0) continue;
    for (const activity of item.system.activities.contents) {
      if (activity.type === "attack" && activity.canUse && activity.attack?.type?.value === "melee") {
        choices.push({ uuid: activity.uuid, label: item.name ? `${item.name} · ${activity.name}` : activity.name });
        exits.push(distances[exit - 1]!);
      }
    }
  }
  const hasUnarmed = actor.items.contents.some(item => item.system.identifier === "unarmed-strike"
    && item.system.activities.contents.some(activity => choices.some(choice => choice.uuid === activity.uuid)));
  const unarmedExit = distances.findIndex((distance, index) => index > 0 && distances[index - 1]! <= 5 && distance > 5);
  if (!hasUnarmed && unarmedExit >= 0) {
    choices.push({ uuid: unarmed, label });
    exits.push(distances[unarmedExit - 1]!);
  }
  if (choices.length && actor.items.contents.some(item => item.type === "feat" && item.system.identifier === "war-caster")) {
    for (const item of actor.items.contents.filter(item => item.type === "spell")) {
      for (const activity of item.system.activities.contents) {
        const range = activity.range?.units === "touch" ? 5 : Number(activity.range?.value);
        if (activity.type !== "attack" || !activity.canUse || activity.activation?.type !== "action" || (activity.activation.value ?? 1) !== 1
          || activity.target?.template?.type || Number(activity.target?.affects?.count) !== 1
          || !["creature", "enemy"].includes(activity.target?.affects?.type ?? "")
          || !exits.some(distance => distance <= range)) continue;
        choices.push({ uuid: activity.uuid, label: item.name ? `${item.name} · ${activity.name}` : activity.name, spell: true });
      }
    }
  }
  return choices;
}

function makeOffer(
  combat: Combat, actor: Actor, target: Token, activity: string, action: string, opportunity = false,
  extra: { defender?: string; choices?: AttackChoice[] } = {},
): Offer | undefined {
  const turn = reactionTurn(combat, { actor, activation: { type: "reaction" } });
  if (!turn || turn.spent) return;
  const { game } = api();
  const owners = game.users.contents.filter(user => !user.isGM && actor.testUserPermission(user, "OWNER"));
  const recipient = owners.length ? owners.find(user => user.active) : game.users.activeGM;
  if (!recipient) return;
  return {
    id: api().foundry.utils.randomID(),
    recipient: recipient.id, activity, target: target.uuid, combat: combat.id,
    round: combat.round, turn: combat.turn, opportunity,
    labels: {
      actor: actor.name,
      action,
      target: target.name,
    },
    ...extra,
  };
}

function targetsOf(message: Chat | undefined): NonNullable<NonNullable<Chat["system"]>["targets"]> {
  return message && !message.blind && !message.whisper?.length ? message.system?.targets ?? [] : [];
}

type Deliver = (data: Offer | undefined) => void;

function attackOffer(message: Chat, deliver: Deliver): void {
  const { game } = api();
  if (message.type !== "attack" || game.users.activeGM?.id !== game.user.id) return;
  const combat = sceneCombat(message.speaker?.scene);
  const roll = message.rolls?.[0];
  const sourceId = message.speaker?.token;
  if (!combat?.started || !roll) return;
  const source = (sourceId ? combat.turns.find(entry => entry.token?.id === sourceId)?.token : undefined)
    ?? combat.turns.find(entry => entry.actor?.uuid.endsWith(`.Actor.${message.speaker?.actor}`)
      || entry.actor?.uuid === `Actor.${message.speaker?.actor}`)?.token;
  if (!source) return;
  for (const target of targetsOf(message)) {
    const token = combat.turns.find(entry => entry.token?.uuid === target.token)?.token;
    const actor = token?.actor;
    const ac = target.ac ?? actor?.system?.attributes?.ac?.value ?? null;
    if (token && actor && ac !== null && !roll.isCritical && !roll.isFumble && roll.total >= ac && roll.total < ac + 5) {
      const shield = spell(actor, "shield");
      if (shield) deliver(makeOffer(combat, actor, source, shield.uuid, shield.item.name ?? shield.name));
    }
  }
}

async function spellOffers(message: Chat, deliver: Deliver): Promise<void> {
  const { game, fromUuid } = api();
  if (game.users.activeGM?.id !== game.user.id || message.type !== "usage" || message.system?.item?.type !== "spell"
    || !message.system.item.uuid || message.blind || message.whisper?.length) return;
  const combat = sceneCombat(message.speaker?.scene);
  if (!combat?.started) return;
  const item = await fromUuid(message.system.item.uuid) as (Item & { actor?: Actor }) | null;
  if (!item?.actor) return;
  const source = actorToken(combat, item.actor, message.speaker?.token);
  if (!source) return;
  const magicMissile = item.system.identifier === "magic-missile";
  const components = item.system.properties;
  const canCounter = ["vocal", "somatic", "material"].some(component => components?.has(component));
  for (const entry of combat.turns) {
    const token = entry.token;
    if (!token?.actor || token.uuid === source.uuid) continue;
    const shield = magicMissile && targetsOf(message).some(target => target.token === token.uuid) ? spell(token.actor, "shield") : undefined;
    if (shield) deliver(makeOffer(combat, token.actor, source, shield.uuid, shield.item.name ?? shield.name));
    const counter = canCounter && hostile(token, source) && tokenDistance(token, source) <= 60 && canSee(token, source)
      ? spell(token.actor, "counterspell") : undefined;
    if (counter) deliver(makeOffer(combat, token.actor, source, counter.uuid, counter.item.name ?? counter.name));
  }
}

function movementOffers(token: Token, movement: {
  method: string; id?: string; origin: Point; destination: Point;
  passed?: { waypoints?: (Point & { action?: string })[] };
}, deliver: Deliver): void {
  const { game, canvas } = api();
  const combat = sceneCombat(token.parent?.id);
  if (!canvas || !combat?.started || game.users.activeGM?.id !== game.user.id
    || combat.turns[combat.turn]?.token?.uuid !== token.uuid) return;
  const waypoints = movement.passed?.waypoints ?? [];
  const actions = api().CONFIG.Token.movement.actions;
  const teleport = movement.method === "teleport" || waypoints.some(point => point.action
    && (point.action === "disengage" || actions[point.action]?.teleport));
  if (teleport || token.actor?.statuses.has("disengage")) return;
  for (const entry of combat.turns) {
    const defender = entry.token;
    if (!defender?.actor || !hostile(defender, token) || defender.actor.statuses.has("incapacitated")
      || !canSee(defender, token)) continue;
    const distances = [movement.origin, ...waypoints, movement.destination]
      .map(point => tokenDistance(defender, token, point));
    const choices = opportunityChoices(defender.actor, distances, localize("UnarmedStrike"));
    if (!choices.length) continue;
    const offer = makeOffer(combat, defender.actor, token, choices[0]!.uuid, localize("OpportunityAttack"), true, {
      defender: defender.uuid, choices,
    });
    if (offer && movement.id) offer.id = `${movement.id}:${defender.uuid}`;
    deliver(offer);
  }
}

export class ReactionOffers {
  private hooks: [string, number][] = [];
  private active = new Set<string>();
  private dismissed = new Set<string>();
  private queued: Promise<void> = Promise.resolve();
  private openOffer?: { data: Offer; close(): Promise<unknown> };

  enable(): void {
    if (this.hooks.length) return;
    const { Hooks } = runtime();
    this.hooks = [
      ["updateCombat", Hooks.on("updateCombat", this.closeExpired)],
      ["deleteCombat", Hooks.on("deleteCombat", this.closeExpired)],
      ["moveToken", Hooks.on("moveToken", (token: Token, movement: Parameters<typeof movementOffers>[1]) => {
        movementOffers(token, movement, this.deliver);
      })],
      ["createChatMessage", Hooks.on("createChatMessage", (message: Chat) => {
        attackOffer(message, this.deliver);
        void spellOffers(message, this.deliver).catch(notifyError);
      })],
    ];
    api().game.socket.on(socketEvent, this.receive);
  }

  disable(): void {
    if (this.hooks.length) api().game.socket.off(socketEvent, this.receive);
    for (const [name, id] of this.hooks) runtime().Hooks.off(name, id);
    this.hooks = [];
    this.closeExpired();
  }

  private closeExpired = (): void => {
    const offer = this.openOffer;
    if (!offer || (this.hooks.length && this.current(offer.data))) return;
    this.openOffer = undefined;
    void offer.close().catch(notifyError);
  };

  private deliver = (data: Offer | undefined): void => {
    if (!data) return;
    const { game } = api();
    if (data.recipient === game.user.id) this.receive(data);
    else game.socket.emit(socketEvent, data);
  };

  private current(data: Offer): Combat | undefined {
    const { game } = api();
    const combat = game.combats?.get(data.combat) ?? game.combat;
    return combat?.started && combat.id === data.combat && combat.round === data.round && combat.turn === data.turn
      ? combat : undefined;
  }

  private receive = (data: Offer): void => {
    if (!data?.id || data.recipient !== api().game.user.id || this.dismissed.has(data.id)
      || !this.current(data) || !data.labels) return;
    this.dismissed.add(data.id);
    if (this.dismissed.size > 256) this.dismissed.delete(this.dismissed.values().next().value!);
    this.queued = this.queued.then(async () => {
      if (this.hooks.length && this.current(data)) await this.prompt(data);
    }).catch(notifyError);
  };

  private async prompt(data: Offer): Promise<void> {
    const content = document.createElement("p");
    content.textContent = runtime().game.i18n.format("FVH.ReactionOffer", data.labels);
    const container = document.createElement("div");
    container.append(content);
    let choice = data.activity;
    if (data.choices?.length) {
      const label = document.createElement("label");
      label.textContent = localize("OpportunityChoice");
      const select = document.createElement("select");
      select.name = "fvh-opportunity-attack";
      for (const entry of data.choices) {
        const option = document.createElement("option");
        option.value = entry.uuid;
        option.textContent = entry.label;
        select.append(option);
      }
      label.append(select);
      container.append(label);
    }
    const accepted = await api().foundry.applications.api.DialogV2.confirm({
      classes: ["fvh-reaction-offer"],
      render: (_event: Event, dialog: { close(): Promise<unknown> }) => {
        this.openOffer = { data, close: () => dialog.close() };
        this.closeExpired();
      },
      window: { title: localize("ReactionUse") },
      content: container.outerHTML,
      yes: {
        label: localize("ReactionUse"),
        callback: (_event: Event, button: HTMLButtonElement) => {
          const selected = button.form?.elements.namedItem("fvh-opportunity-attack");
          if (selected instanceof HTMLSelectElement) choice = selected.value;
          return true;
        },
      },
      no: { label: localize("ReactionIgnore") },
      rejectClose: false,
    });
    this.openOffer = undefined;
    if (accepted) await this.accept({ ...data, activity: choice });
  }

  private async accept(data: Offer): Promise<void> {
    const { game, fromUuid } = api();
    const combat = this.current(data);
    if (!combat) return;
    const defender = combat.turns.find(entry => entry.token?.uuid === data.defender)?.token?.actor;
    const choice = data.choices?.find(entry => entry.uuid === data.activity);
    if (data.opportunity && (!defender?.testUserPermission(game.user, "OWNER")
      || !choice)) return;
    const activity = data.opportunity && data.activity === unarmed && defender
      ? this.unarmedActivity(defender)
      : await fromUuid(data.activity) as Activity | null;
    if (!activity?.actor?.testUserPermission(game.user, "OWNER") || !activity.canUse) return;
    if (data.opportunity && activity.actor.uuid !== defender?.uuid) return;
    if (combat.round !== data.round || combat.turn !== data.turn) return;
    const turn = availability(combat, activity);
    if (!turn || turn.spent || this.active.has(turn.actor.uuid)) return;
    this.active.add(turn.actor.uuid);
    try {
      const target = combat.turns.find(entry => entry.token?.uuid === data.target)?.token;
      if (!target?.actor) return;
      const message = {
        data: { system: { targets: [{ actor: target.actor.uuid, token: target.uuid, name: target.name }] } },
      };
      if (!data.opportunity) {
        if (activity.item.system.identifier === "counterspell") await activity.use({}, {}, message);
        else await activity.use();
        return;
      }
      const spend = () => turn.actor.setFlag(MODULE_ID, "reactionAvailableRound", { combat: turn.combat, round: turn.nextRound });
      let attackActivity = activity;
      if (choice?.spell) {
        const used = await activity.use({ subsequentActions: false, consume: { action: false } }, {}, message);
        if (!used) return;
        await spend();
        attackActivity = used.message?.getAssociatedActivity({ scaled: true }) ?? activity;
        if (used.message) Object.assign(message.data.system, { origin: used.message.id });
      }
      const [roll] = await attackActivity.rollAttack({}, {}, message) ?? [];
      if (!roll) return;
      if (!choice?.spell) await spend();
      const ac = target.actor.system?.attributes?.ac?.value;
      if (roll.isFumble || (ac != null && !attackHits(roll.total, ac, roll.isCritical))) return;
      await attackActivity.rollDamage({
        ability: roll.options?.ability, attackMode: roll.options?.attackMode, isCritical: roll.isCritical,
      }, { configure: true, options: { defaultButton: roll.isCritical ? "critical" : "normal" } }, message);
    } finally {
      this.active.delete(turn.actor.uuid);
    }
  }

  private unarmedActivity(actor: Actor): Activity | undefined {
    const name = localize("UnarmedStrike");
    const id = "fvhUnarmedStrike";
    const strength = actor.system?.abilities?.str?.mod ?? 0;
    const proficiency = actor.system?.attributes?.prof ?? 0;
    // Временный предмет запускает штатный бросок атаки без изменения листа.
    const item = new (api().CONFIG.Item.documentClass)({
      name, type: "weapon",
      system: {
        equipped: true, proficient: 1, quantity: 1, type: { value: "simpleM" },
        damage: { base: { custom: { enabled: true, formula: "max(0, 1 + @mod)" }, types: ["bludgeoning"] } },
        activities: {
          [id]: {
            _id: id, type: "attack", name,
            attack: { flat: true, bonus: String(strength + proficiency), type: { value: "melee", classification: "weapon" } },
          },
        },
      },
    }, { parent: actor });
    return item.system.activities.contents[0];
  }
}
