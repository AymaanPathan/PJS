/**
 * The demo's records are made the way people make them: signed in as the person whose job it is, through the app's own
 * routes. So every rule, stamp and log entry is the real one, and a route that changes breaks the demo's test, not a class.
 */
import type { FastifyInstance } from "fastify";

type Method = "GET" | "POST" | "PUT" | "PATCH";
export type Call = <T = any>(who: string, method: Method, url: string, body?: unknown) => Promise<T>;

export function signInAs(app: FastifyInstance, password: string, headers: Record<string, string>): Call {
  const cookies = new Map<string, string>();
  const send = async (method: Method, url: string, body: unknown, cookie?: string) => {
    const res = await app.inject({ method, url, payload: body as object | undefined, headers: { ...headers, ...(cookie ? { cookie } : {}) } });
    if (res.statusCode >= 300) throw new Error(`Demo data: ${method} ${url} answered ${res.statusCode}: ${res.body.slice(0, 400)}`);
    return res;
  };
  return async (who, method, url, body) => {
    let cookie = cookies.get(who);
    if (!cookie) {
      const res = await send("POST", "/api/auth/login", { username: who, password });
      cookie = String(res.headers["set-cookie"]).split(";")[0]!;
      cookies.set(who, cookie);
    }
    const res = await send(method, url, body, cookie);
    return (res.body ? res.json() : undefined) as never;
  };
}
