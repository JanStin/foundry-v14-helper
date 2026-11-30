import { localize, MODULE_ID, notifyError, runtime, type Data } from "../../core/foundry.js";

interface User {
  id: string;
  active: boolean;
  isGM: boolean;
  targets: Set<{ document: { uuid: string } }>;
}

interface HitDice {
  value: number;
  spent: number;
  denomination: string | number;
}

interface Item {
  uuid: string;
  id: string;
  type: string;
  actor: Actor;
  system: {
    identifier?: string;
    uses?: { value: number };
    hd?: HitDice;
    activities?: { get(id: string): BattleActivity | undefined };
  };
  update(changes: Data): Promise<unknown>;
}

interface Actor {
  uuid: string;
  name: string;
  system: { attributes: { hd?: HitDice & { classes?: Item[] } }; isNPC?: boolean };
  items: { get(id: string): Item | undefined; find(fn: (item: Item) => boolean): Item | undefined };
  testUserPermission(user: User, permission: string): boolean;
  update(changes: Data): Promise<unknown>;
}

interface TargetToken {
  uuid: string;
  name: string;
  texture: { src: string };
  actor: Actor;
}

interface BattleActivity {
  id: string;
  type: string;
  item: Item;
  consumption?: { targets: { type: string; target: string; value: string }[] };
  use(config: Data, dialog: Data, message: Data): Promise<unknown>;
  rollDamage(config: Data, dialog: Data, message: Data): Promise<unknown>;
}

interface RequestData {
  item: string;
  activity: string;
  token: string;
  owner: string;
}

interface ChatMessage {
  id: string;
  author: User | null;
  getFlag(namespace: string, key: string): unknown;
  setFlag(namespace: string, key: string, value: unknown): Promise<unknown>;
}

interface BattleRuntime {
  game: {
    user: User;
    users: { contents: User[]; activeGM?: User };
    messages: { get(id: string): ChatMessage | undefined };
  };
  ChatMessage: { create(data: Data): Promise<unknown> };
  fromUuid(uuid: string): Promise<unknown>;
}

const battleRuntime = () => globalThis as unknown as BattleRuntime;
const nativeUses = new Set<string>();
const pending = new Set<string>();
const busy = new Set<string>();
const sentResponses = new Set<string>();
const requestKey = "battleMedicRequest";
const responseKey = "battleMedicResponse";

function kitTarget(activity: BattleActivity): number {
  if (activity.type !== "heal" || activity.item.type !== "feat"
    || activity.item.system.identifier !== "healer") return -1;
  return activity.consumption?.targets.findIndex(target => target.type === "itemUses"
    && (target.target === "healers-kit" || activity.item.actor.items.get(target.target)?.system.identifier === "healers-kit")) ?? -1;
}

function hitDie(actor: Actor) {
  const pool = actor.system.attributes.hd;
  const cls = pool?.classes?.find(item => (item.system.hd?.value ?? 0) > 0);
  const die = actor.system.isNPC ? pool : cls?.system.hd;
  if (!die || die.value < 1) return;
  const denomination = typeof die.denomination === "number" ? `d${die.denomination}` : die.denomination;
  if (!/^d(?:4|6|8|10|12|20)$/.test(denomination)) return;
  return {
    document: cls ?? actor, die, denomination,
    path: cls ? "system.hd.spent" : "system.attributes.hd.spent",
    currentSpent: () => cls ? cls.system.hd?.spent : actor.system.attributes.hd?.spent,
  };
}

function warn(key: string): void {
  runtime().ui.notifications.warn(localize(key));
}

async function resolveTarget(uuid: string): Promise<TargetToken | undefined> {
  const token = await battleRuntime().fromUuid(uuid) as (TargetToken & { documentName?: string }) | null;
  return token?.documentName === "Token" && token.actor ? token : undefined;
}

function canUseKit(activity: BattleActivity): boolean {
  const target = activity.consumption?.targets[kitTarget(activity)];
  if (!target || Number(target.value) !== 1) return false;
  const actor = activity.item.actor;
  const kit = actor.items.get(target.target)
    ?? actor.items.find(item => item.system.identifier === "healers-kit");
  return (kit?.system.uses?.value ?? 0) > 0;
}

async function useBattleMedic(activity: BattleActivity, token: TargetToken): Promise<boolean> {
  const target = token.actor;
  const key = activity.item.uuid;
  if (busy.has(key)) return false;
  busy.add(key);
  try {
    const hit = hitDie(target);
    if (!hit) { warn("HealerNoDie"); return false; }
    if (!canUseKit(activity)) { warn("HealerNoKit"); return false; }

    const original = hit.die.spent;
    await hit.document.update({ [hit.path]: original + 1 });
    let consumed: unknown;
    try {
      nativeUses.add(key);
      consumed = await activity.use({
        subsequentActions: false, consume: { resources: [kitTarget(activity)], spellSlot: false },
      }, { configure: false }, { create: false });
    } finally {
      nativeUses.delete(key);
      if (!consumed && hit.currentSpent() === original + 1) {
        await hit.document.update({ [hit.path]: original });
      }
    }
    if (!consumed) return false;

    await activity.rollDamage({
      hookNames: ["fvhBattleMedic"], fvhHitDie: hit.denomination,
    }, { configure: false }, {
      data: { system: { targets: [{ actor: target.uuid, token: token.uuid, name: token.name, img: token.texture.src }] } },
    });
    return true;
  } finally {
    busy.delete(key);
  }
}

async function requestBattleMedic(activity: BattleActivity): Promise<void> {
  const { game, ChatMessage } = battleRuntime();
  const tokens = [...game.user.targets];
  if (tokens.length !== 1) { warn("HealerSelectTarget"); return; }
  const token = tokens[0]!.document.uuid;
  const document = await resolveTarget(token);
  if (!document) { warn("HealerSelectTarget"); return; }
  const target = document.actor;
  const hit = hitDie(target);
  if (!hit) { warn("HealerNoDie"); return; }
  if (!canUseKit(activity)) { warn("HealerNoKit"); return; }
  if (target.testUserPermission(game.user, "OWNER")) {
    await useBattleMedic(activity, document);
    return;
  }
  const gm = game.users.activeGM;
  const playerOwners = game.users.contents.filter(user => !user.isGM && target.testUserPermission(user, "OWNER"));
  const owner = playerOwners.length ? playerOwners.find(user => user.active) : gm;
  if (!gm || !owner) { warn("HealerNoOwner"); return; }

  const request: RequestData = { item: activity.item.uuid, activity: activity.id, token, owner: owner.id };
  const content = runtime().game.i18n.format("FVH.HealerApprovalRequest", {
    healer: activity.item.actor.name,
    target: document.name,
    die: hit.denomination,
  });
  await ChatMessage.create({
    content: content.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    whisper: [...new Set([owner.id, gm.id, game.user.id])],
    flags: { [MODULE_ID]: { [requestKey]: request } },
  });
}

export function onBattleMedicUse(activity: BattleActivity): false | undefined {
  if (kitTarget(activity) < 0 || nativeUses.has(activity.item.uuid)) return;
  void requestBattleMedic(activity).catch(notifyError);
  return false;
}

export function addBattleMedicDie(config: { fvhHitDie: string; rolls: { parts: string[]; options: Data }[] }): void {
  const roll = config.rolls[0];
  if (!roll || !/^d(?:4|6|8|10|12|20)$/.test(config.fvhHitDie)) return;
  roll.parts.unshift(`1${config.fvhHitDie}`);
  roll.options.type = "healing";
  roll.options.types = ["healing"];
}

export function showBattleMedicApproval(message: ChatMessage, html: HTMLElement): void {
  const request = message.getFlag(MODULE_ID, requestKey) as RequestData | undefined;
  const { game, ChatMessage } = battleRuntime();
  if (!request || request.owner !== game.user.id || message.getFlag(MODULE_ID, "battleMedicStatus")
    || sentResponses.has(message.id)) return;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = localize("HealerApprove");
  button.addEventListener("click", () => {
    const gm = game.users.activeGM;
    if (!gm || !message.author) { warn("HealerNoOwner"); return; }
    if (sentResponses.has(message.id)) return;
    sentResponses.add(message.id);
    button.disabled = true;
    void ChatMessage.create({
      content: localize("HealerApproved"),
      whisper: [...new Set([gm.id, game.user.id, message.author.id])],
      flags: { [MODULE_ID]: { [responseKey]: message.id } },
    }).catch(error => {
      sentResponses.delete(message.id);
      button.disabled = false;
      notifyError(error);
    });
  });
  html.querySelector(".message-content")?.append(button);
}

export async function processBattleMedicApproval(response: ChatMessage): Promise<void> {
  const { game } = battleRuntime();
  if (game.users.activeGM?.id !== game.user.id) return;
  const id = response.getFlag(MODULE_ID, responseKey);
  if (typeof id !== "string" || pending.has(id)) return;
  const message = game.messages.get(id);
  const request = message?.getFlag(MODULE_ID, requestKey) as RequestData | undefined;
  if (!message?.author || !request || !response.author || response.author.id !== request.owner
    || message.getFlag(MODULE_ID, "battleMedicStatus")) return;

  pending.add(id);
  try {
    const target = await resolveTarget(request.token);
    const item = await battleRuntime().fromUuid(request.item) as Item | null;
    const activity = item?.system.activities?.get(request.activity);
    if (!target?.actor.testUserPermission(response.author, "OWNER") || !item?.actor?.testUserPermission(message.author, "OWNER")
      || !activity || kitTarget(activity) < 0) return;

    await message.setFlag(MODULE_ID, "battleMedicStatus", "processing");
    try {
      const used = await useBattleMedic(activity, target);
      await message.setFlag(MODULE_ID, "battleMedicStatus", used ? "used" : "unavailable");
    } catch (error) {
      await message.setFlag(MODULE_ID, "battleMedicStatus", "failed");
      throw error;
    }
  } finally {
    pending.delete(id);
  }
}
