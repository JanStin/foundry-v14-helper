import { localize, runtime } from "../../core/foundry.js";

interface SkillRoll {
  subject?: { isOwner: boolean; items: { some(fn: (item: { type: string; system: { identifier?: string } }) => boolean): boolean } };
}

interface RollPart {
  parts?: string[];
}

interface SkillDialog {
  configure?: boolean;
  applicationClass?: {
    configure(config: SkillRoll, dialog: SkillDialog, message: unknown): Promise<unknown>;
  };
  options?: {
    buildConfig?(process: SkillRoll, roll: RollPart, form: unknown, index: number): unknown;
  };
}

const bonus = "1d4[Guidance]";

export function offerGuidance(config: SkillRoll, dialog: SkillDialog): void {
  const api = globalThis as unknown as {
    game: { combat?: { started: boolean } };
    foundry: { applications: { api: { DialogV2: { confirm(options: object): Promise<boolean> } } } };
  };
  const actor = config.subject;
  const original = dialog.applicationClass;
  if (api.game.combat?.started || !actor?.isOwner || !original
    || !actor.items.some(item => item.type === "spell" && item.system.identifier === "guidance")) return;

  dialog.configure = true;
  dialog.applicationClass = {
    async configure(process, options, message) {
      const accepted = await api.foundry.applications.api.DialogV2.confirm({
        window: { title: localize("GuidanceTitle") },
        content: `<p>${localize("GuidancePrompt")}</p>`,
        yes: { label: localize("GuidanceConfirm") },
        no: { label: localize("GuidanceDecline") },
        rejectClose: false,
      });
      if (accepted && !api.game.combat?.started) {
        const build = options.options?.buildConfig;
        options.options ??= {};
        options.options.buildConfig = (process, roll, form, index) => {
          const result = build?.(process, roll, form, index);
          roll.parts ??= [];
          if (!roll.parts.includes(bonus)) roll.parts.push(bonus);
          return result;
        };
      }
      return original.configure(process, options, message);
    },
  };
}

export class Guidance {
  private hook?: number;

  enable(): void {
    this.hook ??= runtime().Hooks.on("dnd5e.preRollSkill", offerGuidance);
  }

  disable(): void {
    if (this.hook === undefined) return;
    runtime().Hooks.off("dnd5e.preRollSkill", this.hook);
    this.hook = undefined;
  }
}
