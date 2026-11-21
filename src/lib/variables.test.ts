import { describe, expect, it } from "vitest";

import type { Variable_Serialize } from "./ipc/bindings";
import {
  extractTokens,
  mergeVariables,
  missingTokens,
  toHeaderEntries,
} from "./variables";

function variable(
  key: string,
  value: string,
  extra: Partial<Variable_Serialize> = {},
): Variable_Serialize {
  return { key, value, enabled: true, secret: false, ...extra };
}

describe("mergeVariables", () => {
  it("applies globals < collection < environment precedence", () => {
    const merged = mergeVariables({
      globals: [variable("baseUrl", "https://global")],
      collection: [variable("baseUrl", "https://collection"), variable("tenant", "acme")],
      environment: [variable("baseUrl", "https://staging")],
    });

    expect(merged.find((item) => item.key === "baseUrl")).toMatchObject({
      value: "https://staging",
      scope: "environment",
    });
    expect(merged.find((item) => item.key === "tenant")?.scope).toBe("collection");
  });

  it("ignores disabled and blank variables", () => {
    const merged = mergeVariables({
      globals: [variable(" ", "x"), variable("off", "x", { enabled: false })],
    });
    expect(merged).toEqual([]);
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
