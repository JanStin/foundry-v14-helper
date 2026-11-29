import { expect, it } from "vitest";
import { lightState } from "../../src/features/lighting-controls/state.js";

it("свет без hidden включён и переключается в выключенный", () => {
  expect(lightState(undefined)).toEqual({ enabled: true, nextHidden: true });
});
it("выключенный свет включается, повторное действие выключает его", () => {
  const off = lightState(true);
  expect(off.enabled).toBe(false);
  const on = lightState(off.nextHidden);
  expect(on.enabled).toBe(true);
  expect(on.nextHidden).toBe(true);
});
