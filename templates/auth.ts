type Secret = string | (() => string | Promise<string>);
type Login = { username: string; password: string };

export interface Credentials {
  /* credential-fields */
}

type Scheme = {kind: string; name: string; location: string};
const schemes: Record<string, Scheme> = /* schemes */ {};

export async function authorize(
  options: string[][],
  credentials: Credentials,
  headers: Headers,
  query: URLSearchParams,
): Promise<void> {
  const values = credentials as Record<string, Login | Secret>;
  const selected = options.find(group => group.every(id => Object.hasOwn(values,id) && values[id]));
  if (!selected) throw new Error("Missing credentials for " + options.map(g => g.join(" + ")).join(" or "));
  for (const id of selected) {
    const {kind, name, location} = schemes[id];
    const secret = values[id];
    let value: string;
    if (kind === "basic") {
      if (typeof secret !== "object" || !secret.username || !secret.password) throw new Error("Missing Basic credentials");
      const bytes = new TextEncoder().encode(secret.username + ":" + secret.password);
      value = "Basic " + btoa(Array.from(bytes, n=>String.fromCharCode(n)).join(""));
    } else {
      const key = typeof secret === "function" ? await secret() : secret;
      if (typeof key !== "string" || !key) throw new Error("Missing API key or access token");
      value = kind === "bearer" ? "Bearer " + key : key;
    }
    if (location === "query") query.set(name, value);
    else headers.set(name, value);
  }
}
