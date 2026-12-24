/** Tiny typed fetch wrapper. Cookies carry the Better Auth session; no API keys ever reach the browser. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

export function createClient(baseUrl = "") {
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await fetch(baseUrl + path, { method, credentials: "include", headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let j: any = null;
    try { j = text ? JSON.parse(text) : null; } catch { j = text; }
    if (!r.ok) throw new ApiError(r.status, j?.error ?? j?.message ?? `HTTP ${r.status}`, j?.details);
    return j as T;
  }
  return {
    get: <T = any>(p: string) => request<T>("GET", p),
    post: <T = any>(p: string, b?: unknown) => request<T>("POST", p, b ?? {}),
    patch: <T = any>(p: string, b: unknown) => request<T>("PATCH", p, b),
    del: <T = any>(p: string) => request<T>("DELETE", p),
    auth: {
      signIn: (email: string, password: string) => request("POST", "/api/auth/sign-in/email", { email, password }),
      signUp: (email: string, password: string, name: string) => request("POST", "/api/auth/sign-up/email", { email, password, name }),
      signOut: () => request("POST", "/api/auth/sign-out", {}),
      session: () => request<{ user: { id: string; email: string; name: string; role?: "admin" | "viewer" } } | null>("GET", "/api/auth/get-session"),
      bootstrap: () => request<{ needsAdmin: boolean }>("GET", "/api/bootstrap"),
    },
  };
}
export const api = createClient();
