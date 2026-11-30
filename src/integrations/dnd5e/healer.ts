import { localize, notifyError, runtime } from "../../core/foundry.js";
import { addBattleMedicDie, onBattleMedicUse, processBattleMedicApproval, showBattleMedicApproval } from "./battle-medic.js";

interface HealerItem {
  actor?: { items: { some(predicate: (item: HealerItem) => boolean): boolean } };
  type: string;
  system: { identifier?: string };
}

interface Activity {
  item: HealerItem;
  type: string;
  consumption?: { targets: { type: string; target: string }[] };
}

interface HealingRoll {
  dice: { modifiers: string[] }[];
  options: { type?: string; fvhHealer?: boolean };
  resetFormula(): string;
}

interface RollMessage {
  isContentVisible: boolean;
  rolls: { options: HealingRoll["options"]; dice: { results: { rerolled?: boolean }[] }[] }[];
}

export function applyHealingReroll(
  rolls: HealingRoll[],
  { subject }: { subject?: Activity },
  _dialog: unknown,
  message: { data?: { type?: string } },
): void {
  const item = subject?.item;
  if (!item?.actor?.items.some(owned => owned.type === "feat" && owned.system.identifier === "healer")) return;

  const battleMedic = item.type === "feat" && item.system.identifier === "healer" && subject?.type === "heal"
    && subject.consumption?.targets.some(target => target.type === "itemUses");
  if (item.type !== "spell" && !battleMedic) return;

  for (const roll of rolls) {
    const isHealing = roll.options.type === "healing"
      || (!roll.options.type && message.data?.type === "healing");
    if (!isHealing) continue;
    for (const die of roll.dice) {
      if (die.modifiers.some(modifier => /^r(?:1|=1|r(?:1|=1)?)?$/.test(modifier))) continue;
      die.modifiers.unshift("r=1");
      roll.options.fvhHealer = true;
    }
    if (roll.options.fvhHealer) roll.resetFormula();
  }
}

function showReroll(message: RollMessage, html: HTMLElement): void {
  if (!message.isContentVisible || html.querySelector(".fvh-healer-reroll")) return;
  const rerolled = message.rolls.some(roll => roll.options.fvhHealer
    && roll.dice.some(die => die.results.some(result => result.rerolled)));
  if (!rerolled) return;
  const label = document.createElement("p");
  label.className = "fvh-healer-reroll";
  label.textContent = localize("HealerReroll");
  html.querySelector(".message-content")?.append(label);
}

export class Healer {
  private hooks: [string, number][] = [];

  enable(): void {
    if (this.hooks.length) return;
    const { Hooks } = runtime();
    this.hooks = [
      ["dnd5e.postDamageRollConfiguration", Hooks.on("dnd5e.postDamageRollConfiguration", applyHealingReroll)],
      ["dnd5e.preUseActivity", Hooks.on("dnd5e.preUseActivity", onBattleMedicUse)],
      ["dnd5e.preRollFvhBattleMedic", Hooks.on("dnd5e.preRollFvhBattleMedic", addBattleMedicDie)],
      ["createChatMessage", Hooks.on("createChatMessage", (message: Parameters<typeof processBattleMedicApproval>[0]) => {
        void processBattleMedicApproval(message).catch(notifyError);
      })],
      ["renderChatMessageHTML", Hooks.on("renderChatMessageHTML", showBattleMedicApproval)],
      ["renderChatMessageHTML", Hooks.on("renderChatMessageHTML", showReroll)],
    ];
  }

  disable(): void {
    for (const [name, id] of this.hooks) runtime().Hooks.off(name, id);
    this.hooks = [];
  }
}
