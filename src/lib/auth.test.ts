import { describe, expect, it } from "vitest";

import {
  authFromSaved,
  authOverrideHeader,
  authToPayload,
  defaultAuth,
  resolveEffectiveAuth,
} from "./auth";
import type { Collection_Serialize, Folder_Serialize } from "./ipc/bindings";
import { createRow } from "./rows";

function collection(auth: Collection_Serialize["auth"]): Collection_Serialize {
  return {
    schemaVersion: 3,
    kind: "collection",
    id: "collection-1",
    name: "Payments",
    description: "",
    variables: [],
    auth,
    scripts: { preRequest: "", tests: "" },
    items: [],
  };
}

function folder(
  id: string,
  name: string,
  auth: Folder_Serialize["auth"],
): Folder_Serialize {
  return {
    id,
    name,
    description: "",
    variables: [],
    auth,
    scripts: { preRequest: "", tests: "" },
    items: [],
  };
}

describe("resolveEffectiveAuth", () => {
  it("uses request auth before folder and collection", () => {
    const resolved = resolveEffectiveAuth({
      requestAuth: { ...defaultAuth(), type: "bearer", token: "request" },
      folders: [folder("f1", "Users", { type: "bearer", token: "folder" })],
      collection: collection({ type: "basic", username: "collection" }),
    });

    expect(resolved).toMatchObject({
      level: "request",
      label: "This request",
      auth: { type: "bearer", token: "request" },
    });
  });

  it("walks folders from inner to outer, then collection", () => {
    const folders = [
      folder("f1", "Users", { type: "inherit" }),
      folder("f2", "Admin", { type: "apiKey", key: "X-Key", value: "v" }),
    ];
    const resolved = resolveEffectiveAuth({
      requestAuth: defaultAuth(),
      folders,
      collection: collection({ type: "basic", username: "collection" }),
    });

    expect(resolved).toMatchObject({
      level: "folder",
      label: "Folder · Admin",
      folderId: "f2",
      auth: { type: "apiKey", key: "X-Key" },
    });

    const collectionResolved = resolveEffectiveAuth({
      requestAuth: defaultAuth(),
      folders: [folder("f1", "Users", { type: "inherit" })],
      collection: collection({ type: "bearer", token: "col" }),
    });
    expect(collectionResolved).toMatchObject({
      level: "collection",
      label: "Collection · Payments",
      auth: { type: "bearer", token: "col" },
    });
  });

  it("falls back to none when every level inherits", () => {
    const resolved = resolveEffectiveAuth({
      requestAuth: defaultAuth(),
      folders: [folder("f1", "Users", { type: "inherit" })],
      collection: collection({ type: "inherit" }),
    });

    expect(resolved.level).toBe("none");
    expect(resolved.auth.type).toBe("inherit");
  });
});

describe("auth serialization", () => {
  it("round-trips saved auth fields", () => {
    expect(
      authFromSaved({ type: "apiKey", key: "X-Key", value: "secret", in: "query" }),
    ).toMatchObject({
      type: "apiKey",
      key: "X-Key",
      value: "secret",
      in: "query",
    });
    expect(authToPayload(authFromSaved({ type: "bearer", token: "abc" }))).toEqual({
      type: "bearer",
      token: "abc",
    });
  });

  it("preserves keychain references without inventing plaintext", () => {
    expect(
      authToPayload(authFromSaved({ type: "bearer", tokenRef: "nixman:token" })),
    ).toEqual({ type: "bearer", token: "", tokenRef: "nixman:token" });
  });

  it("serializes only public OAuth2 configuration", () => {
    const oauth2 = {
      profileId: "profile-1",
      authorizationUrl: "https://provider.test/authorize",
      tokenUrl: "https://provider.test/token",
      clientId: "client-1",
      scopes: ["openid"],
      audience: "",
      callbackPort: undefined,
      tokenRef: "nixman:oauth",
    };
    expect(authToPayload(authFromSaved({ type: "oauth2", oauth2 }))).toEqual({
      type: "oauth2",
      oauth2,
    });
  });

  it("fails closed for unknown auth types", () => {
    expect(authFromSaved({ type: "future-auth" }).type).toBe("none");
  });
  it("warns when a manual Authorization header overrides auth", () => {
    const headers = [
      createRow({ key: "Authorization", value: "Manual", enabled: true }),
    ];
    expect(
      authOverrideHeader({ ...defaultAuth(), type: "bearer", token: "abc" }, headers),
    ).toContain("manual Authorization");
  });
});
