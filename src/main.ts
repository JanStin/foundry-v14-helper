import { MODULE_ID, runtime, notifyError } from "./core/foundry.js";
import { LightingControls } from "./features/lighting-controls/index.js";
import { WallBulkEdit } from "./features/wall-bulk-edit/index.js";

const lighting = new LightingControls();
const walls = new WallBulkEdit();

export function applySettings(): void {
  const { game } = runtime();
  if (!game.ready) return;
  if (game.settings.get(MODULE_ID, "lightingControls")) lighting.enable(); else lighting.disable();
  if (game.settings.get(MODULE_ID, "wallBulkEdit")) walls.enable(); else walls.disable();
}

export function registerSettings(): void {
  for (const [key, label] of [["lightingControls", "Lighting"], ["wallBulkEdit", "Walls"]]) {
    runtime().game.settings.register(MODULE_ID, key!, {
      name: `FVH.Settings.${label}.Name`, hint: `FVH.Settings.${label}.Hint`,
      scope: "world", config: true, type: Boolean, default: true,
      onChange: () => { try { applySettings(); } catch (error) { notifyError(error); } },
    });
  }
}
runtime().Hooks.once("init", registerSettings);
runtime().Hooks.once("ready", () => { try { applySettings(); } catch (error) { notifyError(error); } });
