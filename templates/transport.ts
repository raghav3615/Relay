import { authorize, type Credentials } from "./auth.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(status: number, data: unknown) {
    super("HTTP " + status);
    this.status = status;
    this.data = data;
  }
}

interface Operation {
  method: string;
  path: string;
  security: string[][];
  contentType?: string;
  join?: string[];
  required?: [string, string][];
}

export class Transport {
  private readonly base: string;
  private readonly credentials: Credentials;
  private readonly timeout: number;

  constructor(baseUrl: string, credentials: Credentials, timeout: number) {
    const url = new URL(baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("Provide an absolute HTTP(S) base URL without credentials, query or fragment");
    }
    this.base = url.href.replace(/\/+$/, "");
    this.credentials = credentials;
    this.timeout = timeout;
  }

  async request<T>(op: Operation, params: object = {}): Promise<T> {
    const data = params as Record<string, Record<string, unknown>>;
    for (const [group, key] of op.required ?? []) {
      if (group === "body" ? data.body === undefined : !data[group] || !Object.hasOwn(data[group], key) || data[group][key] == null) {
        throw new Error("Missing " + group + " " + key);
      }
    }
    const path = op.path.replace(/\{([^}]+)\}/g, (_, key: string) => {
      const value = String(data.path[key]);
      if (!value || value === "." || value === "..") throw new Error("Invalid path value");
      return encodeURIComponent(value);
    });
    const url = new URL(this.base + path);
    for (const [key, value] of Object.entries(data.query ?? {})) {
      if (value == null) continue;
      const items = Array.isArray(value) && !op.join?.includes(key) ? value : [value];
      for (const item of items) url.searchParams.append(key, String(item));
    }
    const headers = new Headers({ Accept: "application/json" });
    for (const [key, value] of Object.entries(data.headers ?? {})) {
      if (value != null) headers.set(key, String(value));
    }
    const body = op.contentType ? JSON.stringify(data.body) : undefined;
    if (body !== undefined) headers.set("Content-Type", op.contentType!);
    await authorize(op.security, this.credentials, headers, url.searchParams);
    const response = await fetch(url, {
      method: op.method, headers, body, redirect: "error",
      signal: AbortSignal.timeout(this.timeout),
    });
    const text = await response.text();
    let result: unknown;
    if (text) {
      try {
        result = JSON.parse(text);
      } catch {
        if (response.ok) throw new Error("Expected a JSON response");
        result = text;
      }
    }
    if (!response.ok) throw new ApiError(response.status, result);
    return result as T;
  }
}
