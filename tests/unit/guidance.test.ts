import { afterEach, expect, it, vi } from "vitest";
import { offerGuidance } from "../../src/integrations/dnd5e/guidance.js";

afterEach(() => vi.unstubAllGlobals());

function setup(accepted: boolean, inCombat = false, knowsSpell = true) {
  const confirm = vi.fn(async () => accepted);
  vi.stubGlobal("foundry", { applications: { api: { DialogV2: { confirm } } } });
  vi.stubGlobal("game", { combat: { started: inCombat }, i18n: { localize: (s: string) => s } });
  const config = { subject: { isOwner: true, items: [{ type: "spell", system: { identifier: knowsSpell ? "guidance" : "light" } }] } };
  const roll = { parts: ["1d20"] };
  const dialog: Parameters<typeof offerGuidance>[1] = {
    configure: false,
    applicationClass: {
      async configure(config, dialog) {
        dialog.options?.buildConfig?.(config, roll, null, 0);
        dialog.options?.buildConfig?.(config, roll, null, 0);
        return roll;
      },
    },
  };
  offerGuidance(config, dialog);
  return { confirm, config, dialog, roll };
}

it.each([true, false])("включает отдельную кость в бросок только при согласии %s", async accepted => {
  const f = setup(accepted);
  expect(f.dialog.configure).toBe(true);
  await f.dialog.applicationClass?.configure(f.config, f.dialog, {});
  expect(f.confirm).toHaveBeenCalledOnce();
  expect(f.roll.parts).toEqual(accepted ? ["1d20", "1d4[Guidance]"] : ["1d20"]);
});

it.each([[true, true], [false, false]])("пропускает проверку в бою %s или без заговора %s", (combat, knows) => {
  const f = setup(true, combat, knows);
  expect(f.dialog.configure).toBe(false);
  expect(f.confirm).not.toHaveBeenCalled();
});
