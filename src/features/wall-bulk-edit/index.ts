import { localize, notifyError, runtime, type DocumentApi, type SheetApi } from "../../core/foundry.js";
import { buildWallUpdates, isMixed, segmentDistance } from "./patch.js";

interface Session { documents: DocumentApi[]; dirty: Set<string>; controller?: AbortController; saving?: boolean; }
const MIXED = "__fvh_mixed__";

export class WallBulkEdit {
  private enabled = false;
  private hooks: Array<[string, number]> = [];
  private sessions = new Map<SheetApi, Session>();
  private lastSelection?: { documents: DocumentApi[]; time: number; x: number; y: number };
  private suppressPointerUp = false;

  enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    document.addEventListener("pointerdown", this.onPointerDown, true);
    window.addEventListener("pointerup", this.onPointerUp, true);
    this.hooks.push(["renderWallConfig", runtime().Hooks.on("renderWallConfig", this.onRender)]);
    this.hooks.push(["closeWallConfig", runtime().Hooks.on("closeWallConfig", this.onClose)]);
  }

  disable(): void {
    this.enabled = false;
    document.removeEventListener("pointerdown", this.onPointerDown, true);
    window.removeEventListener("pointerup", this.onPointerUp, true);
    for (const [name, id] of this.hooks) runtime().Hooks.off(name, id);
    this.hooks = [];
    for (const [app, session] of this.sessions) {
      session.controller?.abort();
      void app.close();
    }
    this.sessions.clear();
    this.lastSelection = undefined;
    this.suppressPointerUp = false;
  }

  private onPointerDown = (event: PointerEvent): void => {
    const { canvas, game } = runtime();
    if (!this.enabled || !game.user.isGM || !canvas?.ready || !canvas.walls.active || event.button !== 0 || event.target !== canvas.app.view) return;
    const selected = canvas.walls.controlled.map(wall => wall.document);
    const previous = this.lastSelection;
    // PointerEvent.detail в Chromium равен нулю; пару кликов определяем до обработчиков canvas.
    if (previous && performance.now() - previous.time < 500 && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 8) {
      if (!this.isOverWall(event, previous.documents)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.suppressPointerUp = true;
      this.lastSelection = undefined;
      void this.open(previous.documents);
      return;
    }
    this.lastSelection = selected.length > 1 && this.isOverWall(event, selected)
      ? { documents: selected, time: performance.now(), x: event.clientX, y: event.clientY } : undefined;
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.suppressPointerUp || event.button !== 0) return;
    this.suppressPointerUp = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  private isOverWall(event: PointerEvent, walls: DocumentApi[]): boolean {
    const canvas = runtime().canvas!;
    const rect = canvas.app.view.getBoundingClientRect();
    const toScreen = (x: number, y: number) => {
      const p = canvas.stage.worldTransform.apply({ x, y });
      return { x: rect.left + p.x * rect.width / canvas.app.screen.width, y: rect.top + p.y * rect.height / canvas.app.screen.height };
    };
    return walls.some(wall => {
      const c = wall.c;
      return c?.length === 4 && segmentDistance({x: event.clientX, y: event.clientY}, toScreen(c[0]!, c[1]!), toScreen(c[2]!, c[3]!)) <= 12;
    });
  }

  async open(documents: DocumentApi[]): Promise<void> {
    const { canvas, game, foundry } = runtime();
    if (!this.enabled || !game.user.isGM || documents.length < 2 || !canvas?.scene) return;
    if (documents.some(doc => doc.parent.id !== canvas.scene!.id || !doc.canUserModify(game.user, "update"))) return;
    const app = new foundry.applications.sheets.WallConfig({ document: documents[0], preview: false });
    this.sessions.set(app, { documents: [...documents], dirty: new Set() });
    try { await app.render({ force: true, window: { title: `${localize("WallTitle")} (${documents.length})` } }); }
    catch (error) { this.sessions.delete(app); notifyError(error); }
  }

  private onClose = (app: SheetApi): void => {
    this.sessions.get(app)?.controller?.abort();
    this.sessions.delete(app);
  };

  private onRender = (app: SheetApi, element: HTMLElement): void => {
    // Завершаем адаптацию после всех штатных стадий рендера и обработчиков других модулей.
    requestAnimationFrame(() => {
      if (this.enabled && app.rendered && app.element === element) this.decorate(app, element);
    });
  };

  private decorate(app: SheetApi, element: HTMLElement): void {
    const session = this.sessions.get(app);
    if (!session || !app.form) return;
    session.controller?.abort();
    session.controller = new AbortController();
    const signal = session.controller.signal;
    const form = app.form;
    const data = session.documents.map(doc => doc.toObject());
    element.classList.add("fvh-bulk-wall");
    element.dataset.fvhBulk = "true";
    const note = document.createElement("p");
    note.className = "fvh-bulk-note";
    note.textContent = localize("WallHelp");
    element.querySelector(".fvh-bulk-note")?.remove();
    (element.querySelector(".window-content") ?? form).prepend(note);
    // В штатной форме координаты — информационная строка, а не редактируемое поле.
    for (const node of form.querySelectorAll<HTMLElement>(".coordinates, [id$='-coordinates'], [name='c'], [name^='c.']")) {
      (node.closest(".form-group") ?? node).remove();
    }
    for (const field of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input[name], select[name], multi-select[name], file-picker[name], range-picker[name], color-picker[name]")) {
      if (!field.name || field.type === "hidden") continue;
      if (isMixed(data, field.name)) {
        field.dataset.fvhMixed = "true";
        field.title = localize("Mixed");
        if (field instanceof HTMLSelectElement) {
          for (const option of field.options) option.defaultSelected = false;
          field.prepend(new Option(localize("Mixed"), MIXED, true, true));
          field.value = MIXED;
        } else if (field instanceof HTMLInputElement) {
          if (field.type === "checkbox") field.indeterminate = true;
          else { field.value = ""; field.placeholder = localize("Mixed"); field.required = false; }
        }
        const label = field.closest(".form-group")?.querySelector("label");
        if (label) {
          const badge = document.createElement("span");
          badge.className = "fvh-mixed-label";
          badge.textContent = ` — ${localize("Mixed")}`;
          label.append(badge);
        }
      }
    }
    const markDirty = (event: Event) => {
      const field = (event.target as HTMLElement).closest<HTMLInputElement | HTMLSelectElement>("[name]");
      if (!field?.name) return;
      if (field.value === MIXED) {
        session.dirty.delete(field.name);
        field.dataset.fvhMixed = "true";
        return;
      }
      session.dirty.add(field.name);
      delete field.dataset.fvhMixed;
      if (field instanceof HTMLInputElement) field.indeterminate = false;
      field.closest(".form-group")?.querySelector(".fvh-mixed-label")?.remove();
    };
    form.addEventListener("change", markDirty, { capture: true, signal });
    form.addEventListener("input", markDirty, { capture: true, signal });
    form.addEventListener("submit", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      void this.submit(app, session);
    }, { capture: true, signal });
  }

  private async submit(app: SheetApi, session: Session): Promise<void> {
    if (!this.enabled || session.saving || !app.form || !app.form.reportValidity()) return;
    const { game, canvas, foundry } = runtime();
    const scene = session.documents[0]!.parent;
    if (!game.user.isGM || canvas?.scene?.id !== scene.id) {
      runtime().ui.notifications.warn(localize("SceneChanged"));
      return;
    }
    if (session.documents.some(doc => !scene.walls.get(doc.id) || !doc.canUserModify(game.user, "update"))) {
      runtime().ui.notifications.warn(localize("WallUnavailable"));
      return;
    }
    const values = new foundry.applications.ux.FormDataExtended(app.form).object;
    const updates = buildWallUpdates(session.documents.map(doc => doc.id), values, session.dirty);
    session.saving = true;
    const buttons = app.form.querySelectorAll<HTMLButtonElement>("button[type=submit]");
    buttons.forEach(button => { button.disabled = true; });
    try {
      if (updates.length) await scene.updateEmbeddedDocuments("Wall", updates);
      await app.close();
    } catch (error) {
      session.saving = false;
      notifyError(error);
      buttons.forEach(button => { button.disabled = false; });
    }
  }
}
