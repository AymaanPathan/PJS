import { afterEach, describe, expect, it, vi } from "vitest";

const at = async (pathname: string) => {
  vi.stubGlobal("window", { location: { pathname } });
  vi.resetModules();
  return import("./appMode");
};
/** Enough of a Storage: its keys are its own properties, as in a browser. */
const storage = (keys: string[]) => Object.defineProperty(Object.fromEntries(keys.map((k) => [k, "x"])), "removeItem", { value(this: Record<string, string>, k: string) { delete this[k]; } }) as unknown as Storage;

afterEach(() => { vi.unstubAllGlobals(); });

describe("which mode an address opens", () => {
  it("is the demo only at /demo and below, never for a warehouse whose name merely starts with it", async () => {
    for (const p of ["/demo", "/demo/", "/demo/demo-unit/receipts"]) expect((await at(p)).IS_DEMO, p).toBe(true);
    for (const p of ["/", "/demo-unit/receipts", "/bouake/receipts", "/bouake/demo"]) expect((await at(p)).IS_DEMO, p).toBe(false);
  });

  it("signing out of one mode leaves what the other remembered", async () => {
    const keys = ["anagroci.lastSite", "demo:anagroci.lastSite"];
    const real = storage(keys);
    (await at("/")).clearStorage(real);
    expect(Object.keys(real)).toEqual(["demo:anagroci.lastSite"]);
    const demo = storage(keys);
    (await at("/demo/")).clearStorage(demo);
    expect(Object.keys(demo)).toEqual(["anagroci.lastSite"]);
  });
});
