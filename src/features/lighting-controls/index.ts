import { localize, notifyError, runtime, type PlaceableApi } from "../../core/foundry.js";
import { lightState } from "./state.js";

export class LightingControls {
  private root?: HTMLDivElement;
  private hooks: Array<[string, number]> = [];
  private buttons = new Map<string, HTMLButtonElement>();
  private pending = new Set<string>();
  private frame?: number;

  enable(): void {
    if (this.root) return;
    this.root = document.createElement("div");
    this.root.id = "fvh-lighting-controls";
    document.body.append(this.root);
    for (const name of ["canvasReady", "canvasPan", "activateCanvasLayer", "deactivateCanvasLayer", "drawAmbientLight", "refreshAmbientLight", "updateAmbientLight", "deleteAmbientLight", "renderSceneControls", "updateScene"]) {
      this.hooks.push([name, runtime().Hooks.on(name, () => this.schedule())]);
    }
    this.hooks.push(["canvasTearDown", runtime().Hooks.on("canvasTearDown", () => this.clear())]);
    window.addEventListener("resize", this.schedule);
    this.schedule();
  }

  disable(): void {
    for (const [name, id] of this.hooks) runtime().Hooks.off(name, id);
    this.hooks = [];
    window.removeEventListener("resize", this.schedule);
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.clear();
    this.root?.remove();
    this.root = undefined;
  }

  private clear(): void {
    this.root?.replaceChildren();
    this.buttons.clear();
  }

  private schedule = (): void => {
    if (this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => { this.frame = undefined; this.refresh(); });
  };

  private refresh(): void {
    const { canvas, game } = runtime();
    if (!this.root) return;
    if (!canvas?.ready || !canvas.scene || !canvas.lighting.active || !game.user.isGM) {
      this.clear();
      return;
    }
    const visible = new Set<string>();
    const rect = canvas.app.view.getBoundingClientRect();
    for (const light of canvas.lighting.placeables) {
      const doc = light.document;
      if (light.isPreview || doc.viewed === false || !doc.canUserModify(game.user, "update")) continue;
      const point = canvas.stage.worldTransform.apply({ x: doc.x ?? 0, y: doc.y ?? 0 });
      const x = rect.left + point.x * rect.width / canvas.app.screen.width;
      const y = rect.top + point.y * rect.height / canvas.app.screen.height;
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      visible.add(doc.id);
      let button = this.buttons.get(doc.id);
      if (!button) {
        button = this.createButton(light);
        this.buttons.set(doc.id, button);
        this.root.append(button);
      }
      const { enabled } = lightState(doc.hidden);
      const label = `${localize(enabled ? "LightOn" : "LightOff")}${doc.name ? `: ${doc.name}` : ""}`;
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
      button.classList.toggle("is-off", !enabled);
      button.setAttribute("aria-pressed", String(enabled));
      button.setAttribute("aria-label", label);
      button.title = `${label}\n${localize("LightHelp")}`;
      button.disabled = this.pending.has(doc.id);
    }
    for (const [id, button] of this.buttons) if (!visible.has(id)) {
      button.remove();
      this.buttons.delete(id);
    }
  }

  private createButton(light: PlaceableApi): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "fvh-light-button";
    button.dataset.lightId = light.document.id;
    button.innerHTML = '<i class="fa-solid fa-lightbulb" aria-hidden="true"></i>';
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("click", async event => {
      event.stopPropagation();
      const doc = light.document;
      if (this.pending.has(doc.id)) return;
      this.pending.add(doc.id);
      button.disabled = true;
      try { await doc.update({ hidden: lightState(doc.hidden).nextHidden }); }
      catch (error) { notifyError(error); }
      finally { this.pending.delete(doc.id); this.schedule(); }
    });
    button.addEventListener("contextmenu", event => {
      event.preventDefault();
      event.stopPropagation();
      void light.document.sheet.render({ force: true });
    });
    return button;
  }
}
