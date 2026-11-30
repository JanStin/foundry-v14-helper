import { expect, test } from "@playwright/test";
import type { Data } from "../../src/core/foundry.js";

interface Document {
  id: string;
  delete(): Promise<unknown>;
}
interface Token extends Document {
  x: number;
  y: number;
  move(destination: Data, options: Data): Promise<boolean>;
}
interface Scene extends Document {
  view(): Promise<unknown>;
  tokens: Map<string, Token>;
  createEmbeddedDocuments(type: string, data: Data[]): Promise<Token[]>;
}
interface Combat extends Document {
  started: boolean;
  createEmbeddedDocuments(type: string, data: Data[]): Promise<unknown>;
  startCombat(): Promise<unknown>;
}
interface World {
  game: {
    ready: boolean;
    users: { getName(name: string): Document };
    scenes: Map<string, Scene>;
    combats: Map<string, Combat>;
  };
  canvas: { ready: boolean; scene?: Scene };
  Scene: { create(data: Data): Promise<Scene> };
  Combat: { create(data: Data): Promise<Combat> };
  Actor: { create(data: Data): Promise<Document>; deleteDocuments(ids: string[]): Promise<unknown> };
}

test("R08. Одно движение игрока предлагает ведущему реакции двух противников", async ({ browser }) => {
  test.skip(process.env.FOUNDRY_LIVE_TESTS !== "1", "Требуется тестовый мир с включённым модулем.");
  test.setTimeout(300_000);
  const playerName = process.env.FOUNDRY_PLAYER ?? "Twi";
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const [gm, player] = await Promise.all([contexts[0].newPage(), contexts[1].newPage()]);
  const previous: (string | undefined)[] = [];
  let fixture: { scene: string; combat: string; actors: string[]; mover: string } | undefined;
  try {
    for (const [index, page] of [gm, player].entries()) {
      await page.goto(new URL("/join", process.env.FOUNDRY_URL).href);
      await page.getByRole("combobox").selectOption({ label: index ? playerName : process.env.FOUNDRY_USER ?? "Andre" });
      await page.locator("button[type=submit]").first().click();
      await page.waitForFunction(() => (globalThis as unknown as World).game?.ready, undefined, { timeout: 90_000 });
      previous.push(await page.evaluate(() => (globalThis as unknown as World).canvas.scene?.id));
    }
    fixture = await gm.evaluate(async playerName => {
      const { Actor, Combat, Scene, game } = globalThis as unknown as World;
      const actors: string[] = [];
      let scene: Scene | undefined;
      let combat: Combat | undefined;
      try {
        const owner = game.users.getName(playerName).id;
        const names = ["FVH игрок", "FVH противник A", "FVH противник B"];
        for (const [i, name] of names.entries()) {
          const actor = await Actor.create({ name, type: i ? "npc" : "character",
            ownership: i ? { default: 0 } : { default: 0, [owner]: 3 } });
          actors.push(actor.id);
        }
        scene = await Scene.create({ name: "FVH R08", width: 1400, height: 1000, padding: 0,
          grid: { type: 1, size: 100, distance: 5, units: "ft" }, navigation: true, tokenVision: false });
        const tokens = await scene.createEmbeddedDocuments("Token", actors.map((actorId, i) => ({
          actorId, actorLink: true, name: names[i], x: [600, 400, 700][i], y: 500,
          width: i === 1 ? 2 : 1, height: i === 1 ? 2 : 1, disposition: i ? -1 : 1,
        })));
        combat = await Combat.create({ scene: scene.id, active: true });
        await combat.createEmbeddedDocuments("Combatant", tokens.map((token, i) => ({
          tokenId: token.id, sceneId: scene!.id, initiative: 20 - i,
        })));
        return { scene: scene.id, combat: combat.id, actors, mover: tokens[0]!.id };
      } catch (error) {
        await combat?.delete();
        await scene?.delete();
        if (actors.length) await Actor.deleteDocuments(actors);
        throw error;
      }
    }, playerName);
    for (const page of [gm, player]) {
      await page.waitForFunction(id => (globalThis as unknown as World).game.scenes.has(id), fixture.scene);
      await page.evaluate(id => (globalThis as unknown as World).game.scenes.get(id)!.view().then(() => true), fixture.scene);
      await page.waitForFunction(id => {
        const { canvas } = globalThis as unknown as World;
        return canvas.ready && canvas.scene?.id === id;
      }, fixture.scene);
    }
    await gm.evaluate(id => (globalThis as unknown as World).game.combats.get(id)!.startCombat().then(() => true), fixture.combat);
    await player.waitForFunction(id => (globalThis as unknown as World).game.combats.get(id)?.started, fixture.combat);
    await player.evaluate(async ({ scene, mover }) => {
      const token = (globalThis as unknown as World).game.scenes.get(scene)!.tokens.get(mover)!;
      await token.move({ x: 600, y: 200, action: "walk" }, { animate: false, constrainOptions: { ignoreCost: true } });
      if (token.x !== 600 || token.y !== 200) throw Error("Токен остался на месте");
    }, fixture);
    const offer = gm.locator("dialog.fvh-reaction-offer[open]");
    const names = [];
    for (let i = 0; i < 2; i++) {
      await expect(offer).toHaveCount(1);
      names.push((await offer.innerText()).match(/FVH противник [AB]/)?.[0]);
      await offer.locator("button[data-action=no]").click();
    }
    expect(names.sort()).toEqual(["FVH противник A", "FVH противник B"]);
    await expect(offer).toHaveCount(0);
    await expect(player.locator("dialog.fvh-reaction-offer[open]")).toHaveCount(0);
  } finally {
    try {
      if (fixture) {
        await gm.evaluate(id => (globalThis as unknown as World).game.combats.get(id)?.delete().then(() => true), fixture.combat);
        await Promise.all([gm, player].map((page, i) => page.evaluate(async id => {
          if (id) await (globalThis as unknown as World).game.scenes.get(id)?.view();
        }, previous[i])));
        await gm.evaluate(async ({ scene, actors }) => {
          const world = globalThis as unknown as World;
          await world.game.scenes.get(scene)?.delete();
          await world.Actor.deleteDocuments(actors);
        }, fixture);
      }
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
  }
});
