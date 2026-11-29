import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import type { FoundryRuntime, SceneApi, DocumentApi, Data } from "../../src/core/foundry.js";

interface TestScene extends SceneApi {
  view(): Promise<unknown>;
  delete(): Promise<unknown>;
  createEmbeddedDocuments(type: string, documents: Data[]): Promise<DocumentApi[]>;
  deleteEmbeddedDocuments(type: string, ids: string[]): Promise<unknown>;
}
interface Live extends FoundryRuntime {
  ui: FoundryRuntime["ui"] & { notifications: FoundryRuntime["ui"]["notifications"] & { clear(): void } };
  Scene: { create(data: Data): Promise<TestScene> };
  game: FoundryRuntime["game"] & {
    scenes: { get(id: string): TestScene | undefined };
    i18n: FoundryRuntime["game"]["i18n"] & { translations: Data };
  };
}

test.describe("Функциональность в Foundry VTT 14", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(process.env.FOUNDRY_LIVE_TESTS !== "1", "Для создания тестовых объектов задайте FOUNDRY_LIVE_TESTS=1.");
  let page: Page;
  let context: BrowserContext;
  let sceneId: string;
  let previousSceneId: string | undefined;
  let originalSettings: Record<string, unknown> = {};
  const errors: string[] = [];

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(120_000);
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/modules/foundry-v14-helper/**", async route => {
      const relative = new URL(route.request().url()).pathname.split("/modules/foundry-v14-helper/")[1]!;
      // Раздаём только ресурсы модуля, не открывая исходники, зависимости или локальные сессии.
      if (!/^(scripts\/module\.js|styles\/helper\.css|lang\/(ru|en)\.json)$/.test(relative)) return route.abort();
      const path = resolve(relative);
      if (!path.startsWith(resolve(".") + "/") && !path.startsWith(resolve(".") + "\\")) return route.abort();
      const type = extname(path) === ".js" ? "text/javascript" : extname(path) === ".css" ? "text/css" : "application/json";
      await route.fulfill({ body: await readFile(path), contentType: type });
    });
    await page.goto("/join");
    await page.getByRole("combobox").selectOption({ label: process.env.FOUNDRY_USER ?? "Andre" });
    await page.locator("button[type=submit]").first().click();
    await page.waitForFunction(() => (globalThis as unknown as Live).game?.ready, undefined, { timeout: 90_000 });
    await page.addStyleTag({ url: "/modules/foundry-v14-helper/styles/helper.css" });
    const result = await page.evaluate(async () => {
      const r = globalThis as unknown as Live;
      // Убираем уведомление о программном WebGL в headless-браузере до проверки интерфейса.
      r.ui.notifications.clear();
      const previous = r.canvas?.scene?.id;
      const translations = await fetch("/modules/foundry-v14-helper/lang/ru.json").then(response => response.json());
      r.game.i18n.translations.FVH = translations.FVH;
      // Загружаем модуль в отдельный тестовый клиент; глобальные init/ready не вызываем повторно.
      const url = "/modules/foundry-v14-helper/scripts/module.js";
      const module = await import(url);
      module.registerSettings();
      const old = Object.fromEntries(["lightingControls", "wallBulkEdit"].map(key => [key, r.game.settings.get("foundry-v14-helper", key)]));
      for (const key of Object.keys(old)) if (!old[key]) await r.game.settings.set("foundry-v14-helper", key, true);
      module.applySettings();
      const scene = await r.Scene.create({ name: `FVH test ${Date.now()}`, width: 1600, height: 1200, grid: { size: 100 }, navigation: false, active: false });
      return { id: scene.id, previous, old };
    });
    sceneId = result.id;
    previousSceneId = result.previous;
    originalSettings = result.old;
    await page.evaluate(async id => { await (globalThis as unknown as Live).game.scenes.get(id)!.view(); }, sceneId);
    await page.waitForFunction(id => (globalThis as unknown as Live).canvas?.scene?.id === id && (globalThis as unknown as Live).canvas?.ready, sceneId);
  });

  test.afterAll(async () => {
    if (page && !page.isClosed()) {
      await page.evaluate(async ({ id, previous, settings }) => {
        const r = globalThis as unknown as Live;
        for (const [key, value] of Object.entries(settings)) await r.game.settings.set("foundry-v14-helper", key, value);
        // Все объекты находятся в собственной сцене; игровые сцены не изменяются.
        if (previous) await r.game.scenes.get(previous)?.view();
        if (id) await r.game.scenes.get(id)?.delete();
      }, { id: sceneId, previous: previousSceneId, settings: originalSettings });
    }
    await context?.close();
  });

  test.beforeEach(async () => {
    await page.evaluate(async id => {
      const scene = (globalThis as unknown as Live).game.scenes.get(id)!;
      // Очищаем только объекты собственной тестовой сцены, каждый сценарий начинает независимо.
      for (const [type, collection] of [["Wall", scene.walls], ["AmbientLight", scene.lights]] as const) {
        const ids = collection.contents.map(doc => doc.id);
        if (ids.length) await scene.deleteEmbeddedDocuments(type, ids);
      }
    }, sceneId);
  });

  test("ЛКМ переключает свет, ПКМ открывает настройки, отключение убирает лампочки", async () => {
    const id = await page.evaluate(async () => {
      const r = globalThis as unknown as Live;
      const scene = r.game.scenes.get(r.canvas!.scene!.id)!;
      const lights = await scene.createEmbeddedDocuments("AmbientLight", [{ name: "FVH light", x: 600, y: 400, hidden: false, config: { dim: 10, bright: 5 } }]);
      r.canvas!.lighting.activate();
      return lights[0]!.id;
    });
    const bulb = page.locator(`[data-light-id="${id}"]`);
    await expect(bulb).toBeVisible();
    await expect(bulb).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: test.info().outputPath("lighting.png") });
    await bulb.click();
    await expect(bulb).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(id => (globalThis as unknown as Live).canvas!.scene!.lights.get(id)!.hidden, id)).toBe(true);
    await bulb.click();
    await expect(bulb).toHaveAttribute("aria-pressed", "true");
    await bulb.click({ button: "right" });
    await expect(page.locator(".ambient-light-config")).toBeVisible();
    await page.evaluate(async id => { await (globalThis as unknown as Live).canvas!.scene!.lights.get(id)!.sheet.close(); }, id);
    await page.evaluate(async () => { await (globalThis as unknown as Live).game.settings.set("foundry-v14-helper", "lightingControls", false); });
    await expect(bulb).toHaveCount(0);
    await page.evaluate(async () => { await (globalThis as unknown as Live).game.settings.set("foundry-v14-helper", "lightingControls", true); });
    await expect(bulb).toBeVisible();
  });

  test("Групповой редактор меняет выбранные стены, сохраняя координаты и остальные свойства", async () => {
    const fixture = await page.evaluate(async () => {
      const r = globalThis as unknown as Live;
      r.canvas!.walls.activate();
      const walls = await r.game.scenes.get(r.canvas!.scene!.id)!.createEmbeddedDocuments("Wall", [
        { c: [400, 400, 800, 400], sight: 20, move: 20, door: 0 },
        { c: [400, 600, 800, 600], sight: 0, move: 0, door: 0 },
        { c: [400, 800, 800, 800], sight: 20, move: 20, door: 0 },
      ]);
      // Порядок ответа сервера не связываем с порядком исходного массива.
      return walls.map(wall => ({ id: wall.id, c: wall.c })).sort((a, b) => a.c![1]! - b.c![1]!);
    });
    await openSelectedWalls(page, fixture.slice(0, 2).map(wall => wall.id));
    const editor = page.locator('[data-fvh-bulk="true"]');
    await expect(editor).toBeVisible();
    await expect(editor.locator('[name="sight"]')).toHaveValue("__fvh_mixed__");
    await page.screenshot({ path: test.info().outputPath("wall-editor.png") });
    await expect(editor.locator('[name="c"], [name^="c."], [id$="-coordinates"]')).toHaveCount(0);
    // Возврат к «Разным значениям» отменяет распространение ранее выбранного значения.
    await editor.locator('[name="move"]').selectOption("0");
    await editor.locator('[name="move"]').selectOption("__fvh_mixed__");
    await editor.locator('[name="sight"]').selectOption("0");
    await editor.locator('button[type="submit"]').click();
    await expect(editor).toHaveCount(0);
    const after = await page.evaluate(ids => ids.map(id => {
      const wall = (globalThis as unknown as Live).canvas!.scene!.walls.get(id)!;
      return { id, ...wall.toObject() } as Data;
    }), fixture.map(wall => wall.id));
    expect(after.map(wall => wall.sight)).toEqual([0, 0, 20]);
    expect(after.map(wall => wall.move)).toEqual([20, 0, 20]);
    expect(after.map(wall => wall.c)).toEqual(fixture.map(wall => wall.c));
  });

  test("Отмена не сохраняет, отключение возвращает одиночный редактор", async () => {
    const ids = await createWalls(page, [
      { c: [400, 400, 800, 400], sight: 0 }, { c: [400, 600, 800, 600], sight: 0 },
    ]);
    await page.evaluate(() => { (globalThis as unknown as Live).canvas!.walls.activate(); });
    await openSelectedWalls(page, ids);
    const editor = page.locator('[data-fvh-bulk="true"]');
    await expect(editor).toBeVisible();
    await editor.locator('[name="sight"]').selectOption("20");
    await editor.locator('[data-action="close"]').click();
    expect(await page.evaluate(ids => ids.map(id => (globalThis as unknown as Live).canvas!.scene!.walls.get(id)!.toObject().sight), ids)).toEqual([0, 0]);
    await page.evaluate(async () => { await (globalThis as unknown as Live).game.settings.set("foundry-v14-helper", "wallBulkEdit", false); });
    await openSelectedWalls(page, ids);
    await expect(page.locator('[data-fvh-bulk="true"]')).toHaveCount(0);
    await expect(page.locator(".wall-config:not(.placeable-palette)")).toBeVisible();
    await page.evaluate(async id => { await (globalThis as unknown as Live).canvas!.scene!.walls.get(id)!.sheet.close(); }, ids[0]!);
    await page.evaluate(async () => { await (globalThis as unknown as Live).game.settings.set("foundry-v14-helper", "wallBulkEdit", true); });
    expect(errors).toEqual([]);
  });

  test("Сохранение без изменений не меняет данные стен", async () => {
    await createWalls(page, [
      { c: [400, 400, 800, 400], sight: 20, move: 20 }, { c: [400, 600, 800, 600], sight: 0, move: 0 },
    ]);
    await page.evaluate(() => { (globalThis as unknown as Live).canvas!.walls.activate(); });
    const before = await page.evaluate(() => (globalThis as unknown as Live).canvas!.scene!.walls.contents.slice(0, 2).map(wall => wall.toObject()));
    await openSelectedWalls(page, before.map(wall => wall._id as string));
    const editor = page.locator('[data-fvh-bulk="true"]');
    await expect(editor).toBeVisible();
    await editor.locator('button[type="submit"]').click();
    await expect(editor).toHaveCount(0);
    expect(await page.evaluate(() => (globalThis as unknown as Live).canvas!.scene!.walls.contents.slice(0, 2).map(wall => wall.toObject()))).toEqual(before);
  });

  test("Стандартные свойства дверей и пороги применяются ко всей группе", async () => {
    const ids = await page.evaluate(async () => {
      const r = globalThis as unknown as Live;
      const docs = await r.game.scenes.get(r.canvas!.scene!.id)!.createEmbeddedDocuments("Wall", [
        { c: [1000, 400, 1200, 400], door: 0 }, { c: [1000, 600, 1200, 600], door: 1 },
      ]);
      return docs.map(doc => doc.id);
    });
    await openSelectedWalls(page, ids);
    const editor = page.locator('[data-fvh-bulk="true"]');
    await expect(editor).toBeVisible();
    await editor.locator('[name="door"]').selectOption("1");
    await editor.locator('[name="ds"]').selectOption("2");
    await editor.locator('[name="doorSound"]').selectOption("woodBasic");
    await editor.locator('[name="animation.type"]').selectOption("swing");
    await editor.locator('[name="sight"]').selectOption("30");
    await editor.locator('[name="threshold.sight"]').fill("10");
    await editor.locator('[name="dir"]').selectOption("1");
    await editor.locator('button[type="submit"]').click();
    await expect(editor).toHaveCount(0);
    const data = await page.evaluate(ids => ids.map(id => (globalThis as unknown as Live).canvas!.scene!.walls.get(id)!.toObject()), ids);
    for (const wall of data) {
      expect(wall).toMatchObject({ door: 1, ds: 2, doorSound: "woodBasic", sight: 30, dir: 1, threshold: { sight: 10 }, animation: { type: "swing" } });
    }
  });
});

async function createWalls(page: Page, data: Data[]): Promise<string[]> {
  return page.evaluate(async data => {
    const r = globalThis as unknown as Live;
    const docs = await r.game.scenes.get(r.canvas!.scene!.id)!.createEmbeddedDocuments("Wall", data);
    return data.map(source => docs.find(doc => JSON.stringify(doc.c) === JSON.stringify(source.c))!.id);
  }, data);
}

async function openSelectedWalls(page: Page, ids: string[]): Promise<void> {
  await page.waitForFunction(ids => ids.every(id => !!(globalThis as unknown as Live).canvas!.scene!.walls.get(id)!.object?.isVisible), ids);
  const point = await page.evaluate(ids => {
    const r = globalThis as unknown as Live;
    ids.forEach((id, index) => r.canvas!.scene!.walls.get(id)!.object!.control({ releaseOthers: index === 0 }));
    const c = r.canvas!.scene!.walls.get(ids[0]!)!.c!;
    const point = r.canvas!.stage.worldTransform.apply({ x: (c[0]! + c[2]!) / 2, y: (c[1]! + c[3]!) / 2 });
    const rect = r.canvas!.app.view.getBoundingClientRect();
    return { x: rect.left + point.x, y: rect.top + point.y };
  }, ids);
  // Даём canvas обработать наведение до двойного клика при программном WebGL.
  await page.mouse.move(point.x, point.y);
  await page.waitForFunction(id => !!(globalThis as unknown as Live).canvas!.scene!.walls.get(id)!.object?.hover, ids[0]!);
  await page.mouse.dblclick(point.x, point.y);
}
