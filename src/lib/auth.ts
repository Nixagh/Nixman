import type {
  Auth_Serialize,
  Collection_Serialize,
  Folder_Serialize,
  OAuth2Config_Serialize,
} from "./ipc/bindings";
import type { KeyValueRow } from "./rows";

export type AuthKind = "inherit" | "none" | "basic" | "bearer" | "apiKey" | "oauth2";
export type AuthLocation = "header" | "query";

export type OAuth2Draft = OAuth2Config_Serialize;

export type AuthDraft = {
  type: AuthKind;
  username: string;
  password: string;
  passwordRef: string | null;
  token: string;
  tokenRef: string | null;
  key: string;
  value: string;
  valueRef: string | null;
  in: AuthLocation;
  oauth2: OAuth2Draft | null;
};

export const AUTH_KINDS: Array<{ id: AuthKind; label: string }> = [
  { id: "inherit", label: "Inherit from parent" },
  { id: "none", label: "No auth" },
  { id: "basic", label: "Basic Auth" },
  { id: "bearer", label: "Bearer Token" },
  { id: "apiKey", label: "API Key" },
  { id: "oauth2", label: "OAuth2 + PKCE" },
];

const AUTH_KIND_IDS = new Set<AuthKind>(AUTH_KINDS.map((kind) => kind.id));

export function defaultAuth(): AuthDraft {
  return {
    type: "inherit",
    username: "",
    password: "",
    passwordRef: null,
    token: "",
    tokenRef: null,
    key: "",
    value: "",
    valueRef: null,
    in: "header",
    oauth2: null,
  };
}

export function authFromSaved(
  saved?: Partial<Auth_Serialize> | null,
): AuthDraft {
  const type = AUTH_KIND_IDS.has(saved?.type as AuthKind)
    ? (saved?.type as AuthKind)
    : "none";
  return {
    ...defaultAuth(),
    type,
    username: saved?.username ?? "",
    password: saved?.password ?? "",
    passwordRef: saved?.passwordRef ?? null,
    token: saved?.token ?? "",
    tokenRef: saved?.tokenRef ?? null,
    key: saved?.key ?? "",
    value: saved?.value ?? "",
    valueRef: saved?.valueRef ?? null,
    in: saved?.in === "query" ? "query" : "header",
    oauth2: saved?.oauth2
      ? {
          profileId: saved.oauth2.profileId,
          authorizationUrl: saved.oauth2.authorizationUrl,
          tokenUrl: saved.oauth2.tokenUrl,
          clientId: saved.oauth2.clientId,
          scopes: saved.oauth2.scopes,
          audience: saved.oauth2.audience ?? "",
          callbackPort: saved.oauth2.callbackPort,
          tokenRef: saved.oauth2.tokenRef,
        }
      : null,
  };
}

export function authToPayload(auth: AuthDraft): Auth_Serialize {
  switch (auth.type) {
    case "basic":
      return {
        type: auth.type,
        username: auth.username,
        password: auth.password,
        ...(auth.passwordRef ? { passwordRef: auth.passwordRef } : {}),
      } as Auth_Serialize;
    case "bearer":
      return {
        type: auth.type,
        token: auth.token,
        ...(auth.tokenRef ? { tokenRef: auth.tokenRef } : {}),
      } as Auth_Serialize;
    case "apiKey":
      return {
        type: auth.type,
        key: auth.key,
        value: auth.value,
        ...(auth.valueRef ? { valueRef: auth.valueRef } : {}),
        in: auth.in,
      } as Auth_Serialize;
    case "oauth2":
      return {
        type: auth.type,
        oauth2: auth.oauth2,
      } as Auth_Serialize;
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
    case "oauth2":
      return auth.oauth2?.clientId
        ? `OAuth2 · ${auth.oauth2.clientId}`
        : "OAuth2 (not configured)";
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
  if (auth.type === "bearer" || auth.type === "basic" || auth.type === "oauth2") {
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
