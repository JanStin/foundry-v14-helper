import { MODULE_ID, runtime, notifyError } from "./core/foundry.js";
import { LightingControls } from "./features/lighting-controls/index.js";
import { WallBulkEdit } from "./features/wall-bulk-edit/index.js";
import { Healer } from "./integrations/dnd5e/healer.js";
import { Guidance } from "./integrations/dnd5e/guidance.js";
import { ReactionTracker } from "./integrations/dnd5e/reaction-tracker.js";
import { ReactionOffers } from "./integrations/dnd5e/reaction-offers.js";

const lighting = new LightingControls();
const walls = new WallBulkEdit();
const healer = new Healer();
const guidance = new Guidance();
const reactions = new ReactionTracker();
const reactionOffers = new ReactionOffers();

export function applySettings(): void {
  const { game } = runtime();
  if (!game.ready) return;
  if (game.settings.get(MODULE_ID, "lightingControls")) lighting.enable(); else lighting.disable();
  if (game.settings.get(MODULE_ID, "wallBulkEdit")) walls.enable(); else walls.disable();
  if (game.system?.id === "dnd5e" && game.settings.get(MODULE_ID, "healer")) healer.enable();
  else healer.disable();
  if (game.system?.id === "dnd5e" && game.settings.get(MODULE_ID, "guidance")) guidance.enable();
  else guidance.disable();
  if (game.system?.id === "dnd5e" && game.settings.get(MODULE_ID, "reactionTracker")) {
    reactions.enable();
    reactionOffers.enable();
  } else {
    reactions.disable();
    reactionOffers.disable();
  }
}

export function registerSettings(): void {
  const settings = [["lightingControls", "Lighting"], ["wallBulkEdit", "Walls"]];
  if (runtime().game.system?.id === "dnd5e") {
    settings.push(["healer", "Healer"], ["guidance", "Guidance"], ["reactionTracker", "Reactions"]);
  }
  for (const [key, label] of settings) {
    runtime().game.settings.register(MODULE_ID, key!, {
      name: `FVH.Settings.${label}.Name`, hint: `FVH.Settings.${label}.Hint`,
      scope: "world", config: true, type: Boolean, default: true,
      onChange: () => { try { applySettings(); } catch (error) { notifyError(error); } },
    });
  }
}
runtime().Hooks.once("init", registerSettings);
runtime().Hooks.once("ready", () => { try { applySettings(); } catch (error) { notifyError(error); } });
