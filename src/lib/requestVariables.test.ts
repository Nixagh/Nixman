import { describe, expect, it } from "vitest";

import { defaultAuth } from "./auth";
import { createBodyRow } from "./body";
import { collectUsedVariableKeys } from "./requestVariables";
import { FALLBACK_REQUEST_SETTINGS } from "./requestSettings";
import type { Draft } from "./requestTypes";
import { createRow } from "./rows";

function draft(patch: Partial<Draft> = {}): Draft {
  return {
    protocol: "http",
    method: "GET",
    url: "{{baseUrl}}/users",
    params: [createRow()],
    headers: [createRow()],
    bodyMode: "none",
    bodyText: "",
    bodyLanguage: "json",
    bodyEntries: [createBodyRow()],
    binaryPath: "",
    graphqlQuery: "",
    graphqlVariables: "",
    graphqlOperationName: "",
    auth: defaultAuth(),
    settings: { ...FALLBACK_REQUEST_SETTINGS },
    scripts: { preRequest: "", tests: "" },
    ...patch,
  };
}

describe("request variable usage", () => {
  it("collects enabled request fields and skips disabled rows", () => {
    const keys = collectUsedVariableKeys(
      draft({
        headers: [
          createRow({ key: "Authorization", value: "Bearer {{token}}" }),
          createRow({
            key: "X-Disabled",
            value: "{{ignored}}",
            enabled: false,
          }),
        ],
        bodyMode: "raw",
        bodyText: '{"tenant":"{{tenant}}"}',
      }),
    );
    expect(keys).toEqual(expect.arrayContaining(["baseUrl", "token", "tenant"]));
    expect(keys).not.toContain("ignored");
  });

  it("detects variables read from request and inherited scripts", () => {
    const keys = collectUsedVariableKeys(
      draft({
        scripts: {
          preRequest: "pm.environment.set('requestToken', pm.variables.get('local'));",
          tests: "pm.test('x', () => pm.expect(pm.variables.has('flag')).to.be.true);",
        },
      }),
      ["pm.globals.replaceIn('{{globalValue}}'); pm.environment.has('inherited');"],
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        "baseUrl",
        "local",
        "flag",
        "globalValue",
        "inherited",
      ]),
    );
  });
});
