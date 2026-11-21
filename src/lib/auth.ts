import type {
  Auth_Serialize,
  Collection_Serialize,
  Folder_Serialize,
} from "./ipc/bindings";
import type { KeyValueRow } from "./rows";

export type AuthKind = "inherit" | "none" | "basic" | "bearer" | "apiKey";
export type AuthLocation = "header" | "query";

export type AuthDraft = {
  type: AuthKind;
  username: string;
  password: string;
  token: string;
  key: string;
  value: string;
  in: AuthLocation;
};

export const AUTH_KINDS: Array<{ id: AuthKind; label: string }> = [
  { id: "inherit", label: "Inherit from parent" },
  { id: "none", label: "No auth" },
  { id: "basic", label: "Basic Auth" },
  { id: "bearer", label: "Bearer Token" },
  { id: "apiKey", label: "API Key" },
];

const AUTH_KIND_IDS = new Set<AuthKind>(AUTH_KINDS.map((kind) => kind.id));

export function defaultAuth(): AuthDraft {
  return {
    type: "inherit",
    username: "",
    password: "",
    token: "",
    key: "",
    value: "",
    in: "header",
  };
}

export function authFromSaved(
  saved?: Partial<Auth_Serialize> | null,
): AuthDraft {
  const type = AUTH_KIND_IDS.has(saved?.type as AuthKind)
    ? (saved?.type as AuthKind)
    : "inherit";
  return {
    ...defaultAuth(),
    type,
    username: saved?.username ?? "",
    password: saved?.password ?? "",
    token: saved?.token ?? "",
    key: saved?.key ?? "",
    value: saved?.value ?? "",
    in: saved?.in === "query" ? "query" : "header",
  };
}

export function authToPayload(auth: AuthDraft): Auth_Serialize {
  switch (auth.type) {
    case "basic":
      return {
        type: auth.type,
        username: auth.username,
        password: auth.password,
      };
    case "bearer":
      return { type: auth.type, token: auth.token };
    case "apiKey":
      return {
        type: auth.type,
        key: auth.key,
        value: auth.value,
        in: auth.in,
      };
    default:
      return { type: auth.type };
  }
}

export type AuthSourceLevel = "request" | "folder" | "collection" | "none";

export type AuthSource = {
  level: AuthSourceLevel;
  label: string;
  auth: AuthDraft;
  folderId?: string;
};

export function resolveEffectiveAuth(input: {
  requestAuth: AuthDraft;
  folders: Folder_Serialize[];
  collection: Collection_Serialize | null;
}): AuthSource {
  if (input.requestAuth.type !== "inherit") {
    return {
      level: "request",
      label: "This request",
      auth: input.requestAuth,
    };
  }

  for (const folder of [...input.folders].reverse()) {
    const auth = authFromSaved(folder.auth);
    if (auth.type !== "inherit") {
      return {
        level: "folder",
        label: `Folder · ${folder.name}`,
        auth,
        folderId: folder.id,
      };
    }
  }

  if (input.collection) {
    const auth = authFromSaved(input.collection.auth);
    if (auth.type !== "inherit") {
      return {
        level: "collection",
        label: `Collection · ${input.collection.name}`,
        auth,
      };
    }
  }

  return { level: "none", label: "No auth", auth: defaultAuth() };
}

export function authSummary(auth: AuthDraft): string {
  switch (auth.type) {
    case "basic":
      return auth.username ? `Basic · ${auth.username}` : "Basic Auth";
    case "bearer":
      return auth.token ? "Bearer token" : "Bearer Token (empty)";
    case "apiKey":
      return auth.key
        ? `API key · ${auth.key} (${auth.in})`
        : "API Key (missing name)";
    case "none":
      return "No auth";
    case "inherit":
      return "Inherited auth";
  }
}

export function authOverrideHeader(
  auth: AuthDraft,
  headers: KeyValueRow[],
): string | null {
  if (auth.type === "bearer" || auth.type === "basic") {
    const manual = headers.some(
      (row) =>
        row.enabled &&
        row.key.trim().toLowerCase() === "authorization" &&
        row.key.trim() !== "",
    );
    return manual
      ? "A manual Authorization header overrides this auth setting."
      : null;
  }

  if (auth.type === "apiKey" && auth.in === "header" && auth.key.trim()) {
    const manual = headers.some(
      (row) =>
        row.enabled &&
        row.key.trim().toLowerCase() === auth.key.trim().toLowerCase(),
    );
    return manual
      ? `A manual ${auth.key.trim()} header overrides this API key.`
      : null;
  }

  return null;
}
