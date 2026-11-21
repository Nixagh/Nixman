import { describe, expect, it } from "vitest";

import type { Variable_Serialize } from "./ipc/bindings";
import {
  extractTokens,
  mergeVariables,
  missingTokens,
  normalizeEnvironmentColor,
  toHeaderEntries,
  variableColor,
} from "./variables";

function variable(
  key: string,
  value: string,
  extra: Partial<Variable_Serialize> = {},
): Variable_Serialize {
  return { key, value, enabled: true, secret: false, ...extra };
}

describe("mergeVariables", () => {
  it("applies globals < collection < folder < environment precedence", () => {
    const merged = mergeVariables({
      globals: [variable("baseUrl", "https://global")],
      collection: [variable("baseUrl", "https://collection"), variable("tenant", "acme")],
      folders: [
        {
          id: "folder-1",
          name: "Users",
          variables: [variable("baseUrl", "https://folder"), variable("folderOnly", "1")],
        },
      ],
      environment: [variable("baseUrl", "https://staging")],
    });

    expect(merged.find((item) => item.key === "baseUrl")).toMatchObject({
      value: "https://staging",
      scope: "environment",
    });
    expect(merged.find((item) => item.key === "tenant")?.scope).toBe("collection");
    expect(merged.find((item) => item.key === "folderOnly")).toMatchObject({
      scope: "folder",
      scopeId: "folder-1",
    });
  });

  it("ignores disabled and blank variables", () => {
    const merged = mergeVariables({
      globals: [variable(" ", "x"), variable("off", "x", { enabled: false })],
    });
    expect(merged).toEqual([]);
  });

  it("applies a custom environment color only to environment variables", () => {
    const merged = mergeVariables({
      collection: [variable("baseUrl", "https://collection")],
      environment: [variable("token", "abc")],
      environmentColor: "#7C3AED",
    });

    const token = merged.find((item) => item.key === "token");
    const baseUrl = merged.find((item) => item.key === "baseUrl");
    expect(token).toMatchObject({ scope: "environment", color: "#7c3aed" });
    expect(variableColor(token)).toBe("#7c3aed");
    expect(variableColor(baseUrl)).toBe("var(--var-collection)");
  });

  it("rejects malformed environment colors", () => {
    expect(normalizeEnvironmentColor("red")).toBeUndefined();
    expect(normalizeEnvironmentColor("#abc")).toBeUndefined();
    expect(normalizeEnvironmentColor(null)).toBeUndefined();
    expect(normalizeEnvironmentColor(undefined)).toBeUndefined();
  });
});

describe("tokens", () => {
  it("extracts unique tokens", () => {
    expect(
      extractTokens(["{{baseUrl}}/users/{{id}}", "{{id}}", "{{ spaced }}"]),
    ).toEqual(["baseUrl", "id", "spaced"]);
  });

  it("reports missing tokens but allows dynamic variables", () => {
    const variables = mergeVariables({ globals: [variable("baseUrl", "x")] });
    expect(
      missingTokens(
        ["{{baseUrl}}/{{id}}", "{{$guid}}", "{{$unknown}}"],
        variables,
      ),
    ).toEqual(["id", "$unknown"]);
  });

  it("converts merged variables to IPC entries", () => {
    const variables = mergeVariables({ globals: [variable("token", "abc")] });
    expect(toHeaderEntries(variables)).toEqual([
      { key: "token", value: "abc", enabled: true },
    ]);
  });
});
