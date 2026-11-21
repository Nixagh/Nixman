import { describe, expect, it } from "vitest";

import { resolveScriptVariableEntries } from "./scripting";
import type { ScopeVariable } from "./variables";

function variable(key: string, value: string): ScopeVariable {
  return {
    key,
    value,
    secret: false,
    scope: "environment",
    scopeLabel: "Environment",
  };
}

describe("script variable precedence", () => {
  it("keeps environment values changed by pre-request scripts", () => {
    const entries = resolveScriptVariableEntries(
      [variable("token", "base-token")],
      [variable("token", "from-script")],
      [{ key: "token", value: "base-token" }],
    );

    expect(entries).toEqual([
      { key: "token", value: "from-script", enabled: true },
    ]);
  });

  it("lets runtime variables override refreshed scopes", () => {
    const entries = resolveScriptVariableEntries(
      [variable("token", "base-token")],
      [variable("token", "from-script")],
      [
        { key: "token", value: "local-token" },
        { key: "extra", value: "42" },
      ],
    );

    expect(entries).toEqual([
      { key: "token", value: "local-token", enabled: true },
      { key: "extra", value: "42", enabled: true },
    ]);
  });

  it("drops variables removed from the refreshed scopes", () => {
    const entries = resolveScriptVariableEntries(
      [variable("gone", "x")],
      [],
      [{ key: "gone", value: "x" }],
    );

    expect(entries).toEqual([]);
  });
});
