import { describe, expect, it } from "vitest";
import { buildWallUpdates, isMixed, segmentDistance } from "../../src/features/wall-bulk-edit/patch.js";

describe("Изменения выбранных стен", () => {
  it("меняет только явно отредактированные поля и сохраняет различающиеся свойства", () => {
    const walls = [{ _id: "one", sight: 1, move: 0, c: [1, 2, 3, 4] }, { _id: "two", sight: 2, move: 1, c: [5, 6, 7, 8] }];
    const changes = buildWallUpdates(["one", "two"], { sight: 0, move: 9, c: [0, 0, 0, 0] }, new Set(["sight"]));
    expect(changes).toEqual([{ _id: "one", sight: 0 }, { _id: "two", sight: 0 }]);
    expect(walls.map(wall => ({ ...wall, ...changes.find(change => change._id === wall._id) }))).toEqual([
      { _id: "one", sight: 0, move: 0, c: [1, 2, 3, 4] }, { _id: "two", sight: 0, move: 1, c: [5, 6, 7, 8] },
    ]);
  });
  it("запрещает перенос координат и идентификаторов даже из изменённых полей", () => {
    expect(buildWallUpdates(["one"], { c: [], "c.0": 1, _id: "other" }, new Set(["c", "c.0", "_id"]))).toEqual([]);
  });
  it("не выполняет запись при сохранении без изменений", () => {
    expect(buildWallUpdates(["one", "two"], { sight: 2 }, new Set())).toEqual([]);
  });
  it("сохраняет false, ноль и пустую строку как явно выбранные значения", () => {
    expect(buildWallUpdates(["one"], { locked: false, door: 0, doorSound: "" }, new Set(["locked", "door", "doorSound"]))).toEqual([
      { _id: "one", locked: false, door: 0, doorSound: "" },
    ]);
  });
  it("определяет разные вложенные значения и массивы", () => {
    expect(isMixed([{ animation: { speed: 1 } }, { animation: { speed: 2 } }], "animation.speed")).toBe(true);
    expect(isMixed([{ levels: ["a"] }, { levels: ["a"] }], "levels")).toBe(false);
  });
  it("различает клик по стене и рядом с ней, включая нулевую длину", () => {
    expect(segmentDistance({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(segmentDistance({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(5);
  });
});
