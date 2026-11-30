import { localize, MODULE_ID, notifyError, runtime } from "../../core/foundry.js";

type ReactionActor = {
  uuid: string;
  getFlag(namespace: string, key: string): unknown;
  setFlag(namespace: string, key: string, value: { combat: string; round: number }): Promise<unknown>;
};
type ReactionActivity = {
  actor?: ReactionActor;
  activation?: { type?: string };
};
type ReactionCombatant = {
  id?: string;
  actor?: ReactionActor;
};
type Encounter = { id: string; started: boolean; round: number; turn: number; turns: ReactionCombatant[] };

const flag = "reactionAvailableRound";
const activationTypes = new Set(["reaction", "reactiondamage", "reactionmanual"]);

export function reactionTurn(encounter: Encounter | undefined, activity: ReactionActivity) {
  if (!encounter?.started || !activity.actor || !activationTypes.has(activity.activation?.type ?? "")) return;
  const index = encounter.turns.findIndex(combatant => combatant.actor?.uuid === activity.actor?.uuid);
  if (index < 0) return;
  const actor = activity.actor;
  const nextRound = encounter.round + Number(index <= encounter.turn);
  const availability = actor.getFlag(MODULE_ID, flag) as { combat?: string; round?: number } | undefined;
  return {
    actor, combat: encounter.id, nextRound,
    spent: availability?.combat === encounter.id && (availability.round ?? -1) >= nextRound,
  };
}

function currentReaction(activity: ReactionActivity) {
  const game = runtime().game as {
    combat?: Encounter;
    combats?: { contents: (Encounter & { isActive: boolean })[] };
  };
  // Просмотр другого боя в трекере меняет game.combat даже во время активного боя сцены.
  const encounter = game.combats?.contents.find(entry => entry.isActive && entry.started
    && entry.turns.some(combatant => combatant.actor?.uuid === activity.actor?.uuid));
  return reactionTurn(encounter ?? game.combat, activity);
}

export class ReactionTracker {
  private hooks: [string, number][] = [];
  private saving = new Set<string>();
  private trackers = new Map<HTMLElement, { viewed?: Encounter }>();

  enable(): void {
    if (this.hooks.length) return;
    const { Hooks } = runtime();
    this.hooks = [
      ["dnd5e.preUseActivity", Hooks.on("dnd5e.preUseActivity", this.preventSpent)],
      ["dnd5e.postUseActivity", Hooks.on("dnd5e.postUseActivity", this.spend)],
      ["renderCombatTracker", Hooks.on("renderCombatTracker", this.render)],
      ["updateCombat", Hooks.on("updateCombat", this.refresh)],
      ["updateActor", Hooks.on("updateActor", this.refresh)],
      ["updateToken", Hooks.on("updateToken", this.refresh)],
      ["deleteCombat", Hooks.on("deleteCombat", this.refresh)],
    ];
  }

  disable(): void {
    for (const [name, id] of this.hooks) runtime().Hooks.off(name, id);
    this.hooks = [];
    for (const html of this.trackers.keys()) {
      for (const indicator of html.querySelectorAll(".fvh-reaction-status")) indicator.remove();
    }
    this.trackers.clear();
  }

  private render = (tracker: { viewed?: Encounter }, html: HTMLElement): void => {
    this.trackers.set(html, tracker);
    this.refresh();
  };

  private refresh = (): void => {
    for (const [html, tracker] of this.trackers) {
      if (!html.isConnected) {
        this.trackers.delete(html);
        continue;
      }
      for (const row of html.querySelectorAll<HTMLElement>("[data-combatant-id]")) {
        const actor = tracker.viewed?.turns.find(entry => entry.id === row.dataset.combatantId)?.actor;
        const turn = reactionTurn(tracker.viewed, { actor, activation: { type: "reaction" } });
        let icon = row.querySelector<HTMLElement>(".fvh-reaction-status");
        if (!turn) {
          icon?.remove();
          continue;
        }
        if (!icon) {
          icon = document.createElement("span");
          row.querySelector(".token-initiative")?.prepend(icon);
        }
        icon.className = `fvh-reaction-status fa-solid ${turn.spent ? "fa-circle-minus is-spent" : "fa-bolt"}`;
        icon.setAttribute("role", "img");
        const label = localize(turn.spent ? "ReactionUsed" : "ReactionAvailable");
        icon.setAttribute("aria-label", label);
        icon.title = label;
      }
    }
  };

  private preventSpent = (activity: ReactionActivity): false | undefined => {
    const turn = currentReaction(activity);
    if (!turn || (!turn.spent && !this.saving.has(turn.actor.uuid))) return;
    runtime().ui.notifications.warn(localize("ReactionSpent"));
    return false;
  };

  private spend = (activity: ReactionActivity): void => {
    const turn = currentReaction(activity);
    if (!turn || turn.spent || this.saving.has(turn.actor.uuid)) return;
    this.saving.add(turn.actor.uuid);
    void turn.actor.setFlag(MODULE_ID, flag, { combat: turn.combat, round: turn.nextRound }).catch(notifyError)
      .finally(() => this.saving.delete(turn.actor.uuid));
  };
}
