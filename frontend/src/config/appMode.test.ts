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

describe("which year an address opens", () => {
  it("is the one it starts with; demo mode has none, and a warehouse is never one", async () => {
    expect((await at("/2027/bouake/receipts")).APP_ROOT).toBe("/2027");
    expect((await at("/2027")).YEAR).toBe(2027);
    for (const p of ["/", "/bouake/2027", "/20270/x", "/demo/2027"]) expect((await at(p)).YEAR, p).toBeNull();
  });

  it("keeps what each year remembered apart, and signing out empties them all", async () => {
    expect((await at("/2026/")).storageKey("k")).toBe("k");
    expect((await at("/2027/")).storageKey("k")).toBe("y2027:k");
    const kept = storage(["k", "y2027:k", "demo:k"]);
    (await at("/2027/")).clearStorage(kept);
    expect(Object.keys(kept)).toEqual(["demo:k"]);
  });
});

describe("leaving the demo in the same tab", () => {
  it("is noticed by the real app until answered, also after signing in or out of it, and never by the demo itself", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    expect((await at("/")).leftDemo()).toBe(false);

    const demo = await at("/demo/demo-unit/receipts");
    demo.markDemoVisit();
    expect(demo.leftDemo()).toBe(false);

    const real = await at("/sdsd");
    expect(real.leftDemo()).toBe(true);
    const tab = storage([...kept.keys()]);
    real.clearStorage(tab);
    expect(Object.keys(tab)).toEqual([...kept.keys()]);
    real.forgetDemoVisit();
    expect(real.leftDemo()).toBe(false);
  });
});
