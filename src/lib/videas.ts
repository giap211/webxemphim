const API_DEFAULT = "https://api.videas.com/v1";

function apiBase() {
  const configured = process.env.VIDEAS_API_BASE_URL || API_DEFAULT;
  return configured.replace(/\/+$/, "");
}

function apiKey() {
  const key = process.env.VIDEAS_API_KEY;
  if (!key) throw new Error("Thiếu VIDEAS_API_KEY trong Environment Variables của Vercel.");
  return key;
}

export async function videasRequest<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiKey()}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${apiBase()}/${path.replace(/^\/+/, "")}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload?.message || payload?.error || payload?.detail || response.statusText;
    throw new Error(`Videas API (${response.status}): ${detail}`);
  }
  return payload as T;
}

export async function getVideasWorkspaceId(): Promise<string> {
  const result = await videasRequest<{ data?: Array<{ id?: string }> }>("workspaces");
  const workspaceId = result?.data?.[0]?.id;
  if (!workspaceId) throw new Error("Tài khoản Videas chưa có Workspace khả dụng.");
  return workspaceId;
}