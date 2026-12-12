import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const name = "response-tree";

/**
 * Covers the response JSON tree: the view toggle, collapse state, filter coupling
 * and the "Set as variable" path from a tree row and a Set-Cookie row down to
 * disk. The request goes to a loopback server started here so no external
 * network is needed and the payload is known byte for byte.
 */

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.signature";

const PAYLOAD = {
  data: { items: [{ id: 7, sku: "A-1" }, { id: 8 }] },
  token: TOKEN,
  flag: true,
  missing: null,
};

// The sidebar library tree and the scope picker are also role="tree", so every
// probe here is pinned to the response tree by its accessible name.
const TREE = '[role="tree"][aria-label="Response JSON"]';

/**
 * The dialog saves into whichever scope it defaults to, which depends on what the
 * isolated library already holds, so look for the value across the library files.
 */
function storedIn(dataDir, ...needles) {
  const files = [];
  const globals = join(dataDir, "library", "globals.json");
  if (existsSync(globals)) {
    files.push(globals);
  }
  for (const folder of ["collections", "environments"]) {
    const dir = join(dataDir, "library", folder);
    if (!existsSync(dir)) {
      continue;
    }
    for (const entry of readdirSync(dir)) {
      if (entry.endsWith(".json")) {
        files.push(join(dir, entry));
      }
    }
  }
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (needles.every((needle) => text.includes(needle))) {
      return file.slice(dataDir.length + 1).replace(/\\/g, "/");
    }
  }
  return null;
}

const treeSnap = (evaluate) =>
  evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(TREE)});
    if (!root) {
      return null;
    }
    return {
      actions: [...root.querySelectorAll('[aria-label^="Set "]')].map((b) =>
        b.getAttribute("aria-label"),
      ),
      text: root.innerText,
    };
  })()`);

const dialogSnap = (evaluate) =>
  evaluate(`(() => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')];
    const top = dialogs[dialogs.length - 1] || null;
    const key = top ? top.querySelector('input[aria-label="Variable key"]') : null;
    const value = top ? top.querySelector('input[aria-label="Variable value"]') : null;
    const scope = top ? top.querySelector('[role="treeitem"][aria-selected="true"]') : null;
    return {
      titles: dialogs.map((d) => d.getAttribute("aria-label")),
      key: key ? key.value : null,
      keyDisabled: key ? key.disabled : null,
      value: value ? value.value : null,
      scope: scope ? scope.innerText.trim() : null,
      toast: document.body.innerText.match(/Variable saved/)?.[0] ?? null,
    };
  })()`);

export async function run(ctx) {
  const { evaluate, send, clickAt, clickButton, typeInto, waitFor, wait, check, shot, dataDir } =
    ctx;

  // The dialog only closes once the scope write resolved, but the file lands a
  // moment later, so poll the disk instead of trusting the toast.
  const settle = async (needles) => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const found = storedIn(dataDir, ...needles);
      if (found) {
        return found;
      }
      await wait(250);
    }
    return null;
  };

  const server = createServer((_req, res) => {
    res.writeHead(200, {
      "content-type": "application/json",
      "set-cookie": ["session=abc123; Path=/; HttpOnly"],
    });
    res.end(JSON.stringify(PAYLOAD));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/json`;

  try {
    await clickAt(send, evaluate, 'button[aria-label="New request"]', 0);
    if (await waitFor(evaluate, `!!document.querySelector('[role="menuitem"]')`, 4000)) {
      await clickButton(send, evaluate, "HTTP request", {
        exact: false,
        root: '[role="menuitem"]',
      });
    }
    if (!(await waitFor(evaluate, `!!document.querySelector('[aria-label="Request URL"]')`, 12000))) {
      shot("no-request-tab");
    }

    await typeInto(send, evaluate, '[aria-label="Request URL"]', url);
    await clickButton(send, evaluate, "Send");
    const arrived = await waitFor(
      evaluate,
      `document.body.innerText.includes(${JSON.stringify(TOKEN)})`,
      20000,
    );
    check("loopback response renders", Boolean(arrived), { url });

    await clickButton(send, evaluate, "tree");
    const built = await waitFor(evaluate, `!!document.querySelector(${JSON.stringify(TREE)})`, 8000);
    check("tree view switches on", Boolean(built), null);

    let tree = await treeSnap(evaluate);
    check(
      "top level rows are listed",
      Boolean(
        tree &&
          tree.actions.includes("Set token as variable") &&
          tree.actions.includes("Set data as variable"),
      ),
      { actions: tree?.actions ?? null },
    );
    check(
      "collapsed containers only report their size",
      Boolean(tree && tree.text.includes("1 keys") && !tree.text.includes("A-1")),
      { text: tree?.text?.slice(0, 120) ?? null },
    );
    await shot("tree-collapsed");

    await clickAt(send, evaluate, `${TREE} button[aria-label="Expand data"]`, 0);
    await waitFor(
      evaluate,
      `!!document.querySelector(${JSON.stringify(`${TREE} button[aria-label="Expand items"]`)})`,
    );
    await clickAt(send, evaluate, `${TREE} button[aria-label="Expand items"]`, 0);
    await waitFor(
      evaluate,
      `!!document.querySelector(${JSON.stringify(`${TREE} button[aria-label="Expand 0"]`)})`,
    );
    await clickAt(send, evaluate, `${TREE} button[aria-label="Expand 0"]`, 0);
    await waitFor(
      evaluate,
      `document.querySelector(${JSON.stringify(TREE)})?.innerText.includes("A-1")`,
    );
    tree = await treeSnap(evaluate);
    check(
      "expanding reveals nested rows",
      Boolean(tree && tree.actions.includes("Set sku as variable")),
      { actions: tree?.actions ?? null },
    );
    await shot("tree-expanded");

    // ---------------------------------------------------- tree row -> variable
    await clickAt(send, evaluate, `${TREE} button[aria-label="Set token as variable"]`, 0);
    await waitFor(evaluate, `!!document.querySelector('input[aria-label="Variable key"]')`);
    let dialog = await dialogSnap(evaluate);
    check(
      "dialog prefills the name and value but keeps the name editable",
      dialog.key === "token" && dialog.keyDisabled === false && dialog.value === TOKEN,
      { key: dialog.key, keyDisabled: dialog.keyDisabled, value: dialog.value },
    );
    check("a scope is selected by default", Boolean(dialog.scope), { scope: dialog.scope });

    await typeInto(send, evaluate, 'input[aria-label="Variable key"]', "api_token");
    await clickButton(send, evaluate, "Save", { root: '[role="dialog"] button' });
    const closed = await waitFor(
      evaluate,
      `document.querySelectorAll('[role="dialog"]').length === 0`,
    );
    dialog = await dialogSnap(evaluate);
    check("renamed variable saves and the dialog closes", Boolean(closed), {
      toast: dialog.toast,
      titles: dialog.titles,
    });

    const stored = await settle(["api_token", TOKEN]);
    check("variable reaches disk with the response value", Boolean(stored), { stored });

    // ------------------------------------------------------------- filter tie-in
    await typeInto(send, evaluate, 'input[aria-label="JSON filter"]', "data.items[0].sku");
    await waitFor(
      evaluate,
      `(() => { const t = document.querySelector(${JSON.stringify(TREE)}); return t && t.innerText.includes("A-1"); })()`,
    );
    tree = await treeSnap(evaluate);
    check(
      "filter narrows the tree to the matched value",
      Boolean(tree && tree.text.includes("A-1") && !tree.text.includes(TOKEN)),
      { text: tree?.text?.slice(0, 80) ?? null },
    );
    await shot("tree-filtered");
    await clickAt(send, evaluate, 'button[aria-label="Clear JSON filter"]', 0);
    const restored = await waitFor(
      evaluate,
      `(() => { const t = document.querySelector(${JSON.stringify(TREE)}); return t && t.innerText.includes(${JSON.stringify(TOKEN)}); })()`,
    );
    check("clearing the filter brings the whole tree back", Boolean(restored), null);

    // ------------------------------------------------------------ set-cookie row
    await clickAt(send, evaluate, 'button[aria-label="Response tab cookies"]', 0);
    await waitFor(evaluate, `!!document.querySelector('[aria-label="Set session as variable"]')`);
    await clickAt(send, evaluate, 'button[aria-label="Set session as variable"]', 0);
    await waitFor(evaluate, `!!document.querySelector('input[aria-label="Variable value"]')`);
    dialog = await dialogSnap(evaluate);
    check(
      "cookie row seeds a variable too",
      dialog.key === "session" && dialog.value === "abc123",
      { key: dialog.key, value: dialog.value, titles: dialog.titles },
    );
    await clickButton(send, evaluate, "Save", { root: '[role="dialog"] button' });
    const cookieClosed = await waitFor(
      evaluate,
      `document.querySelectorAll('[role="dialog"]').length === 0`,
    );
    const afterCookie = await settle(["session", "abc123"]);
    check("cookie value persisted", Boolean(cookieClosed) && Boolean(afterCookie), {
      stored: afterCookie,
    });
    await shot("variables-saved");

    // ------------------------------------------------------------- raw view fix
    await clickAt(send, evaluate, 'button[aria-label="Response tab body"]', 0);
    await clickButton(send, evaluate, "raw");
    const rawShown = await waitFor(
      evaluate,
      `!!document.querySelector('[aria-label="Response body"]') && !document.querySelector(${JSON.stringify(TREE)})`,
      8000,
    );
    check("raw view is selectable for a JSON body", Boolean(rawShown), null);
    await shot("raw-view");
  } finally {
    server.close();
  }
}
