import { createServer } from "node:http";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export const name = "collection-runner";

/**
 * End-to-end coverage for the collection runner on a real build: the plan comes from the
 * saved collection in tree order and can be narrowed by hand, collection scripts run for
 * every step, the report table agrees with the responses, a step can be reopened as a tab,
 * a run survives leaving the runner screen, an interrupted run keeps what finished, and every
 * finished run is saved for comparison with the next one.
 * The loopback server is started here so the passing step, the failing step and the timing
 * are fully controlled.
 */

const COLLECTION = "Runner QA";
const SCREEN = '[data-runner-screen][aria-label="Run Runner QA"]';
const PLAN = "[data-runner-plan]";
const PILL = "[data-runner-pill]";
const OK_BODY = JSON.stringify({ id: "ok", token: "abc123" });
const MISSING_BODY = JSON.stringify({ error: "not found" });
const URL_FIELD = '[aria-label="Request URL"]';
const SLOW_PATH = "/slow?ms=350";
const EXPORT_DIR = "run-exports";
const CSV_HEADER =
  "run,runLabel,iteration,requestName,method,url,status,responseTimeMs,responseSizeBytes,testsPassed,testsFailed,attempts,error";

const snap = (evaluate) =>
  evaluate(`(() => {
    const top = document.querySelector(${JSON.stringify(SCREEN)});
    const panel = document.querySelector("[data-runner-plan-panel]");
    if (!top) {
      return null;
    }
    const boxes = panel ? [...panel.querySelectorAll("input[type=checkbox]")] : [];
    return {
      footer: (top.querySelector("footer")?.innerText || "").replace(/\\s+/g, " ").trim(),
      plan: (panel?.querySelector("[data-runner-plan] + p")?.innerText || "").replace(/\\s+/g, " ").trim(),
      panel: Boolean(panel),
      tree: !panel && !!document.querySelector("[data-tree-row]"),
      body: top.innerText.replace(/\\s+/g, " "),
      phase: (top.querySelector("[data-runner-phase]")?.innerText || "").trim() || null,
      timing: (top.querySelector("[data-runner-timing]")?.innerText || "")
        .replace(/\\s+/g, " ")
        .trim(),
      runBtn: (() => {
        const b = top.querySelector("footer button:last-of-type");
        if (!b) {
          return null;
        }
        const r = b.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return (
          b.textContent.trim() + (b.disabled ? "(off)" : "") +
          " @" + Math.round(r.left + r.width / 2) + "x" + Math.round(r.top + r.height / 2) +
          " vp " + window.innerWidth + "x" + window.innerHeight +
          (hit === b ? "" : " covered:" + (hit ? hit.tagName + "." + String(hit.className).slice(0, 40) : "none"))
        );
      })(),
      toasts: [...document.querySelectorAll("[data-toaster] p")].map((p) => p.textContent),
      boxes: boxes.length,
      boxState: boxes.map((c) => (c.getAttribute("aria-label") || "?") + "=" + c.checked).join(","),
      rows: [...top.querySelectorAll("tbody tr")]
        .filter((row) => row.querySelectorAll("td").length > 1)
        .map((row) => ({
        cells: [...row.querySelectorAll("td")].map((cell) => cell.innerText.trim()),
        rowId: row.getAttribute("data-runner-row"),
        title: row.getAttribute("title"),
        regression: row.getAttribute("data-runner-regression") ?? null,
        failed: (row.getAttribute("class") || "").includes("danger"),
        viewDisabled: row.querySelector("button")?.disabled ?? null,
      })),
      gate: (top.querySelector("[data-runner-gate]")?.innerText || "")
        .replace(/\\s+/g, " ")
        .trim(),
      lanes: (top.querySelector("[data-runner-concurrency-note]")?.innerText || "")
        .replace(/\\s+/g, " ")
        .trim(),
      buttons: [...top.querySelectorAll("button")].map((b) => b.textContent.trim()).filter(Boolean),
    };
  })()`);

/** What the Runs segment shows: saved rows, the ticked pair, and the diff under them. */
const snapRuns = (evaluate) =>
  evaluate(`(() => {
    const top = document.querySelector(${JSON.stringify(SCREEN)});
    const table = top?.querySelector("[data-runner-runs]");
    if (!top) {
      return null;
    }
    const read = (node) => (node?.innerText || "").replace(/\\s+/g, " ").trim() || null;
    return {
      label: read(top.querySelector('[data-runner-view="runs"]')),
      saved: table
        ? [...table.querySelectorAll("[data-saved-run]")].map((row) => ({
            id: row.getAttribute("data-saved-run"),
            cells: [...row.querySelectorAll("td")].map((cell) => cell.innerText.trim()),
            checked: row.querySelector("input[type=checkbox]")?.checked ?? null,
            title: row.getAttribute("title"),
            baseline: !!row.querySelector("[data-run-baseline-flag]"),
            baselinePressed: row.querySelector("[data-run-baseline]")?.getAttribute("aria-pressed"),
          }))
        : null,
      gateNote: read(top.querySelector("[data-runner-baseline-note]")),
      empty: read(table),
      diff: top.querySelector("[data-run-diff]")
        ? {
            head: read(top.querySelector("[data-run-diff] > div")),
            notes: read(top.querySelector("[data-run-diff] p")),
            flagged: [...top.querySelectorAll("[data-diff-row]")]
              .map((row) => row.getAttribute("data-diff-regression"))
              .filter((state) => state && state !== ""),
            rows: [...top.querySelectorAll("[data-run-diff] tbody tr")].map((row) =>
              [...row.querySelectorAll("td")].map((cell) => cell.innerText.trim()),
            ),
          }
        : null,
    };
  })()`);

/** The sidebar slot clips its child, so width 0 is what "collapsed" looks like. */
const panelWidth = (evaluate) =>
  evaluate(`(() => {
    const panel = document.querySelector("[data-runner-plan-panel]");
    const slot = panel?.parentElement ?? panel;
    const r = slot?.getBoundingClientRect();
    return r ? Math.round(r.width) : null;
  })()`);

/** Toasts auto-dismiss, so the first one is caught rather than waited for. */
const watchToasts = async (evaluate, ms = 6000) => {
  const seen = [];
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const text = await evaluate(
      `[...document.querySelectorAll("[data-toaster] p")].map(p => p.textContent).join(" | ")`,
    );
    for (const part of String(text || "").split(" | ")) {
      if (part && !seen.includes(part)) {
        seen.push(part);
      }
    }
    if (seen.length > 0) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return seen;
};

/**
 * Toasts float over the bottom-right corner, which is where the runner footer buttons are,
 * so a click issued while one is up lands on the toast instead.
 */
const settle = async ({ evaluate, waitFor, wait }) => {
  await waitFor(evaluate, '!document.querySelector("[data-toaster]") ? 1 : 0', 6000);
  await wait(150);
};

/** The footer's last button is Run / Run again; clicking by position avoids label ambiguity. */
const clickRun = async (ctx) => {
  await settle(ctx);
  await ctx.clickAt(ctx.send, ctx.evaluate, `${SCREEN} footer button:last-of-type`, 0);
};

/** Options sit in one wrapped row, so a checkbox is found by the text beside it. */
const toggleOption = async ({ clickAt, evaluate, send, wait }, text) => {
  const index = await evaluate(`(() => {
    const labels = [...document.querySelectorAll(${JSON.stringify(SCREEN)} + " label")];
    return labels.findIndex(l => (l.innerText || "").includes(${JSON.stringify(text)}));
  })()`);
  if (typeof index !== "number" || index < 0) {
    return false;
  }
  await clickAt(send, evaluate, `${SCREEN} label`, index);
  await wait(250);
  return true;
};

/** Scrolls a control into the dialog's clip before aiming at it. */
const reveal = async ({ evaluate, wait }, selector) => {
  await evaluate(
    `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: "center" })`,
  );
  await wait(250);
};

/** Export files land in a folder the spec picks, so Node can read them back byte for byte. */
const exportFiles = (dataDir, extension) => {
  const dir = join(dataDir, EXPORT_DIR);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((file) => file.endsWith(extension))
    .sort();
};

/** Radix puts submenu triggers and plain items in different roles, so both are searched. */
const MENU_ITEMS = '[role="menuitem"], [role="submenu"], [role="menuitemradio"]';

const openMenu = async ({ clickAt, evaluate, send, waitFor }, label) => {
  await clickAt(send, evaluate, `button[aria-label="${label}"]`, 0);
  return waitFor(
    evaluate,
    `!!document.querySelector('[role="menu"] ${MENU_ITEMS}')`,
    5000,
  );
};

const pickMenu = async ({ clickButton, evaluate, send, waitFor }, text) => {
  await clickButton(send, evaluate, text, { exact: false, root: MENU_ITEMS });
  return waitFor(
    evaluate,
    `[...document.querySelectorAll('[role="menuitem"]')].some(i => (i.textContent || '').includes(${JSON.stringify(text)})) || !document.querySelector('[role="menu"]')`,
    4000,
  );
};

const urlText = (evaluate) =>
  evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(URL_FIELD)});
    return field ? field.textContent.trim() : null;
  })()`);

/** Radix opens a submenu on hover, so the trigger is aimed at twice if needed. */
const hoverSubmenu = async ({ clickButton, evaluate, send, waitFor }, text) => {
  await clickButton(send, evaluate, text, { exact: false, root: MENU_ITEMS });
  let ready = await waitFor(
    evaluate,
    `[...document.querySelectorAll('[role="menuitem"]')].some(i => (i.textContent || '').includes("HTTP request"))`,
    2500,
  );
  if (!ready) {
    await clickButton(send, evaluate, text, { exact: false, root: MENU_ITEMS });
    ready = await waitFor(
      evaluate,
      `[...document.querySelectorAll('[role="menuitem"]')].some(i => (i.textContent || '').includes("HTTP request"))`,
      3000,
    );
  }
  return Boolean(ready);
};

/** Adds a request through the collection menu, which is how a person would build a run. */
const addRequest = async (ctx, url) => {
  const { check, clickAt, clickButton, evaluate, send, typeInto, waitFor, wait } = ctx;
  if (!(await openMenu(ctx, `Actions for ${COLLECTION}`))) {
    check("the collection menu opens", false, { url });
    return false;
  }
  if (!(await hoverSubmenu(ctx, "New request"))) {
    check("the request protocol submenu expands", false, { url });
    return false;
  }
  await clickButton(send, evaluate, "HTTP request", { exact: false, root: '[role="menuitem"]' });
  if (!(await waitFor(evaluate, `!!document.querySelector(${JSON.stringify(URL_FIELD)})`, 12000))) {
    check("a request editor appears", false, { url });
    return false;
  }
  await wait(250);
  let typed = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await typeInto(send, evaluate, URL_FIELD, url);
    typed = await urlText(evaluate);
    if (typed === url) {
      break;
    }
    await wait(250);
  }
  check("the run URL reaches the request", typed === url, { typed, wanted: url });
  if (typed !== url) {
    return false;
  }
  await clickAt(send, evaluate, 'button[aria-label="Save request"]', 0);
  const saved = await waitFor(
    evaluate,
    `document.body.innerText.includes("Request saved")`,
    8000,
  );
  check("the request is saved into the collection", Boolean(saved), { url });
  await wait(400);
  return Boolean(saved);
};

const collectionFiles = (dataDir) => {
  const dir = join(dataDir, "library", "collections");
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).map((file) => {
    try {
      return readFileSync(join(dir, file), "utf8");
    } catch {
      return "";
    }
  });
};

/**
 * Saved runs share one append-only file at the data root, so the screen can be checked against
 * what actually landed on disk — including that only metadata was written.
 */
const runsLines = (readDataFile) => {
  const text = readDataFile("runs.jsonl");
  if (!text) {
    return [];
  }
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

/**
 * The specs share one app instance, so the runner has to hand back a clean workspace: a live
 * runner screen or a tab bound to this collection would change which variable scope the
 * next spec's editor defaults to.
 */
const teardown = async (ctx) => {
  const { check, clickAt, clickButton, evaluate, send, waitFor, wait } = ctx;

  // The plan shares the sidebar slot, so a collapsed sidebar left behind would hide the
  // library tree from every spec that runs after this one in the same app instance.
  if (await evaluate(`!!document.querySelector('button[aria-label="Show sidebar"]')`)) {
    await clickAt(send, evaluate, 'button[aria-label="Show sidebar"]', 0).catch(() => null);
    await wait(350);
  }

  await clickAt(send, evaluate, `${SCREEN} button[aria-label="Close runner"]`, 0).catch(() => null);
  await wait(300);
  await clickAt(send, evaluate, `${PILL} button[aria-label="Dismiss runner report"]`, 0).catch(
    () => null,
  );
  await wait(200);

  for (let guard = 0; guard < 8; guard += 1) {
    const open = await evaluate(
      `document.querySelectorAll('div[data-request-tab-id] button[aria-label^="Close "]').length`,
    );
    if (!open) {
      break;
    }
    await clickAt(send, evaluate, 'div[data-request-tab-id] button[aria-label^="Close "]', 0);
    await wait(350);
    // A tab that is still dirty or in flight asks first; answering keeps the loop moving.
    if (await evaluate(`!!document.querySelector('[role="dialog"] button')`)) {
      await clickButton(send, evaluate, "Close tab", { root: '[role="dialog"] button' }).catch(
        () => null,
      );
      await clickAt(send, evaluate, '[role="dialog"] button[aria-label="Close dialog"]', 0).catch(
        () => null,
      );
      await wait(300);
    }
  }

  const present = await waitFor(
    evaluate,
    `!!document.querySelector('button[aria-label="Actions for ${COLLECTION}"]')`,
    1500,
  );
  if (!present) {
    return;
  }
  if (!(await openMenu(ctx, `Actions for ${COLLECTION}`))) {
    check("the QA collection can be deleted", false, null);
    return;
  }
  await pickMenu(ctx, "Delete");
  const asked = await waitFor(
    evaluate,
    `!!document.querySelector('[role="dialog"][aria-label="Delete collection?"]')`,
    5000,
  );
  if (asked) {
    await clickButton(send, evaluate, "Delete collection", { root: '[role="dialog"] button' });
  }
  const gone = await waitFor(
    evaluate,
    `!document.querySelector('button[aria-label="Actions for ${COLLECTION}"]') ? 1 : 0`,
    8000,
  );
  check("the QA collection is removed again", Boolean(gone), { asked: Boolean(asked) });
};

export async function run(ctx) {
  const {
    check,
    clickAt,
    clickButton,
    dataDir,
    evaluate,
    pressKey,
    readDataFile,
    send,
    shot,
    typeInto,
    waitFor,
    wait,
  } = ctx;

  // /slow waits for as long as this spec says and then redirects, so the parallel,
  // regression and export checks below measure a latency and a pair of URLs they chose
  // themselves instead of whatever the machine feels like at that moment.
  let slowHoldMs = 0;
  const slow = { inFlight: 0, peak: 0 };
  const server = createServer((req, res) => {
    if (req.url === "/ok") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(OK_BODY);
      return;
    }
    if (req.url === "/missing") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(MISSING_BODY);
      return;
    }
    if (req.url?.startsWith("/slow")) {
      const asked = Number(new URL(req.url, "http://127.0.0.1").searchParams.get("ms")) || 350;
      slow.inFlight += 1;
      slow.peak = Math.max(slow.peak, slow.inFlight);
      setTimeout(() => {
        slow.inFlight -= 1;
        res.writeHead(302, { location: `${origin}/ok` });
        res.end();
      }, slowHoldMs || asked);
      return;
    }
    res.writeHead(404).end("no route");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  try {
    // ------------------------------------------------------ a collection with two steps
    await clickAt(send, evaluate, 'button[title="New collection"]', 0);
    const prompted = await waitFor(evaluate, `!!document.querySelector('[role="dialog"] input')`, 6000);
    check("the new collection prompt opens", Boolean(prompted), null);
    if (!prompted) {
      await shot("runner-no-prompt");
      return;
    }
    await typeInto(send, evaluate, '[role="dialog"] input', COLLECTION);
    await clickButton(send, evaluate, "Create", { root: '[role="dialog"] button' });
    const named = await waitFor(
      evaluate,
      `!!document.querySelector('button[aria-label="Actions for ${COLLECTION}"]')`,
      8000,
    );
    check("the collection shows in the tree", Boolean(named), null);
    if (!named) {
      await shot("runner-no-collection");
      return;
    }

    if (!(await addRequest(ctx, `${origin}/ok`))) {
      await shot("runner-no-first-request");
      return;
    }
    if (!(await addRequest(ctx, `${origin}/missing`))) {
      await shot("runner-no-second-request");
      return;
    }

    // A collection script has to run for every step, so the Tests column carries results.
    if (!(await openMenu(ctx, `Actions for ${COLLECTION}`))) {
      await shot("runner-script-menu-closed");
      return;
    }
    await pickMenu(ctx, "Edit scripts");
    const hasEditor = await waitFor(
      evaluate,
      `!!document.querySelector('button[aria-label="Insert script snippet"]')`,
      6000,
    );
    check("the scripts editor opens", Boolean(hasEditor), null);
    if (hasEditor) {
      await clickAt(send, evaluate, 'button[aria-label="Insert script snippet"]', 0);
      await waitFor(
        evaluate,
        `[...document.querySelectorAll('[role="menuitemradio"]')].some(i => (i.textContent || '').includes("Status is 2xx"))`,
        4000,
      );
      await clickButton(send, evaluate, "Status is 2xx", { exact: false, root: MENU_ITEMS });
      await wait(500);
      await clickButton(send, evaluate, "Save scripts", { root: '[role="dialog"] button' });
      const stored = await waitFor(
        evaluate,
        `document.body.innerText.includes("Scripts saved")`,
        8000,
      );
      check("the collection test script saves", Boolean(stored), null);
      check(
        "the script reaches the collection file on disk",
        collectionFiles(dataDir).some((text) => text.includes("status is 2xx")),
        { files: collectionFiles(dataDir).length },
      );
    }
    if (await waitFor(evaluate, `!!document.querySelector('[role="dialog"]')`, 600)) {
      await clickButton(send, evaluate, "Cancel", { root: '[role="dialog"] button' }).catch(() => null);
      await wait(400);
    }

    // ----------------------------------------------------------------- the runner screen
    if (!(await openMenu(ctx, `Actions for ${COLLECTION}`))) {
      await shot("runner-no-menu-for-run");
      return;
    }
    await pickMenu(ctx, "Run collection");
    const opened = await waitFor(evaluate, `!!document.querySelector(${JSON.stringify(SCREEN)})`, 6000);
    check("Run collection opens the runner screen", Boolean(opened), null);
    if (!opened) {
      await shot("runner-no-screen");
      return;
    }
    await wait(400);
    let s = await snap(evaluate);
    check(
      "the plan counts the saved requests before starting",
      Boolean(s && s.footer?.includes("2 requests")),
      { footer: s?.footer ?? null },
    );
    check(
      "the plan lists every request so they can be picked",
      s?.boxes === 2 && s.plan === "2/2 selected",
      { boxes: s?.boxes ?? null, plan: s?.plan ?? null },
    );
    check("the plan takes the sidebar slot instead of the library tree", Boolean(s?.panel) && !s?.tree, {
      panel: s?.panel ?? null,
      tree: s?.tree ?? null,
    });
    const wide = await panelWidth(evaluate);
    await clickAt(send, evaluate, '[data-runner-plan-panel] button[aria-label="Hide sidebar"]', 0);
    await wait(450);
    const narrow = await panelWidth(evaluate);
    check("the runner plan collapses with the sidebar", wide > 200 && narrow === 0, {
      wide,
      narrow,
    });
    await clickAt(send, evaluate, 'button[aria-label="Show sidebar"]', 0);
    await wait(450);
    s = await snap(evaluate);
    check(
      "expanding the sidebar brings the same plan back",
      (await panelWidth(evaluate)) > 200 && s?.plan === "2/2 selected",
      { plan: s?.plan ?? null },
    );
    check("the request workspace is replaced by the runner", !(await evaluate(
      `!!document.querySelector('[aria-label="Request URL"]')`,
    )), null);

    // ------------------------------------------------------- narrowing the plan by hand
    await clickAt(send, evaluate, `${PLAN} input[type=checkbox]`, 1);
    await wait(350);
    s = await snap(evaluate);
    check("unchecking a request changes the plan", s?.plan === "1/2 selected", {
      plan: s?.plan ?? null,
    });
    check(
      "the footer counts only what is selected",
      Boolean(s && s.footer?.includes("1 request · 1 iteration")),
      { footer: s?.footer ?? null },
    );
    await clickRun(ctx);
    const earlyToasts = await watchToasts(evaluate);
    const rightAfter = await snap(evaluate);
    const narrowed = await waitFor(
      evaluate,
      `document.body.innerText.includes("Run finished") ? 1 : 0`,
      25000,
    );
    await wait(400);
    s = await snap(evaluate);
    check("only the selected request runs", Boolean(narrowed) && s?.rows?.length === 1, {
      rows: s?.rows?.length ?? null,
      phase: s?.phase ?? null,
      runBtn: s?.runBtn ?? null,
      toasts: s?.toasts ?? null,
      early: earlyToasts,
      justAfter: { footer: rightAfter?.footer, plan: rightAfter?.plan, boxState: rightAfter?.boxState, runBtn: rightAfter?.runBtn },
      footer: s?.footer ?? null,
    });
    if (!narrowed) {
      await shot("runner-narrowed-run");
    }
    check("the step that ran is the one left selected", s?.rows?.[0]?.cells?.[2] === "200", {
      status: s?.rows?.[0]?.cells?.[2] ?? null,
      cells: s?.rows?.[0]?.cells ?? null,
    });
    const toastUp = await evaluate(`!!document.querySelector("[data-toaster]")`);
    const clear = await snap(evaluate);
    check(
      "a toast keeps clear of the runner footer buttons",
      !toastUp || !clear?.runBtn?.includes("covered:"),
      { toastUp, runBtn: clear?.runBtn ?? null },
    );
    await clickButton(send, evaluate, "None", { root: "[data-runner-plan-panel] button" });
    await wait(300);
    s = await snap(evaluate);
    check("clearing the plan empties the selection", s?.plan === "0/2 selected", {
      plan: s?.plan ?? null,
    });
    check("an empty plan cannot start a run", Boolean(s?.runBtn?.includes("(off)")), {
      runBtn: s?.runBtn ?? null,
    });
    await clickButton(send, evaluate, "All", { root: "[data-runner-plan-panel] button" });
    await wait(300);
    s = await snap(evaluate);
    check("select all restores the whole plan", s?.plan === "2/2 selected", {
      plan: s?.plan ?? null,
    });

    // ----------------------------------------------------------------- the report table
    await clickRun(ctx);
    const finished = await waitFor(
      evaluate,
      `document.body.innerText.includes("Run finished") ? 1 : 0`,
      25000,
    );
    check("the run reports its outcome", Boolean(finished), { toast: (await snap(evaluate))?.body?.match(/Run (finished|stopped)[^·]*/)?.[0] ?? null });
    await wait(500);

    s = await snap(evaluate);
    const rows = s?.rows ?? [];
    check("every planned request produced one step", rows.length === 2, {
      rows: rows.length,
      footer: s?.footer ?? null,
    });
    check(
      "steps keep tree order and carry their real statuses",
      rows[0]?.cells?.[2] === "200" && rows[1]?.cells?.[2] === "404",
      { first: rows[0]?.cells?.[2], second: rows[1]?.cells?.[2] },
    );
    check(
      "the collection script ran on both steps",
      rows[0]?.cells?.[5] === "1/1" && rows[1]?.cells?.[5] === "0/1",
      { tests: rows.map((row) => row.cells?.[5]) },
    );
    check(
      "only the step whose assertion failed is tinted",
      rows[0]?.failed === false && rows[1]?.failed === true,
      { tinted: rows.map((row) => row.failed) },
    );
    check(
      "the summary counts steps and assertions separately",
      Boolean(
        s &&
          /2 steps/.test(s.body) &&
          /1 passed/.test(s.body) &&
          /1 failed/.test(s.body) &&
          /1 assertions passed · 1 failed/.test(s.body),
      ),
      { body: s?.body?.slice(0, 240) ?? null },
    );
    check("the progress reaches the whole plan", Boolean(s && s.footer?.includes("2/2 steps")), {
      footer: s?.footer ?? null,
    });
    check(
      "time and size are measured for each step",
      rows.every((row) => /\d/.test(row.cells?.[3] ?? "") && /\d/.test(row.cells?.[4] ?? "")),
      { cells: rows.map((row) => row.cells?.slice(3, 5)) },
    );
    await shot("runner-report");

    // ---------------------------------------------------------- reopen a step response
    const viewable = rows.findIndex((row) => row.viewDisabled === false);
    check("a finished step can be reopened", viewable >= 0, {
      viewDisabled: rows.map((row) => row.viewDisabled),
    });
    if (viewable >= 0) {
      await clickAt(send, evaluate, `${SCREEN} tbody tr button`, viewable);
      const tab = await waitFor(
        evaluate,
        `(() => {
          const names = [...document.querySelectorAll('button[aria-label^="Close "]')].map(b => b.getAttribute('aria-label'));
          return names.some(n => n.includes("iteration 1")) ? 1 : 0;
        })()`,
        8000,
      );
      check("reopening a step opens a tab holding its response", Boolean(tab), {
        tabs: await evaluate(
          `[...document.querySelectorAll('button[aria-label^="Close "]')].map(b => b.getAttribute('aria-label'))`,
        ),
      });
      const readable = await waitFor(
        evaluate,
        `document.body.innerText.includes("abc123") ? 1 : 0`,
        8000,
      );
      check("the reopened response body is readable", Boolean(readable), null);
      check("showing the response brings the workspace back", !(await waitFor(
        evaluate,
        `!!document.querySelector(${JSON.stringify(SCREEN)})`,
        800,
      )), null);
      await shot("runner-reopened");
      // The pill is how the report comes back once the runner screen is not on screen.
      await clickAt(send, evaluate, `${PILL} button`, 0);
      const back = await waitFor(
        evaluate,
        `!!document.querySelector(${JSON.stringify(SCREEN)})`,
        4000,
      );
      check("the status bar pill returns to the report", Boolean(back), {
        pill: await evaluate(
          `document.querySelector(${JSON.stringify(PILL)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`,
        ),
      });
    }

    // ------------------------------------------------------------- the failures filter
    const filter = await evaluate(
      `(() => {
        const labels = [...document.querySelectorAll(${JSON.stringify(SCREEN)} + " label")];
        return labels.findIndex(l => (l.innerText || "").includes("Failures only"));
      })()`,
    );
    check("the failures filter is offered", typeof filter === "number" && filter >= 0, {
      labels: await evaluate(
        `[...document.querySelectorAll(${JSON.stringify(SCREEN)} + " label")].map(l => l.innerText.trim())`,
      ),
    });
    if (typeof filter === "number" && filter >= 0) {
      await clickAt(send, evaluate, `${SCREEN} label`, filter);
      await wait(600);
      const only = await snap(evaluate);
      const shown = only?.rows ?? [];
      check(
        "the filter keeps only the failed step",
        shown.length === 1 && shown[0]?.cells?.[2] === "404",
        { statuses: shown.map((row) => row.cells?.[2]) },
      );
      await clickAt(send, evaluate, `${SCREEN} label`, filter);
      await wait(500);
    }

    // ------------------------------------------------------- pause, resume, then stop
    const iterationField = await waitFor(
      evaluate,
      `!!document.querySelector(${JSON.stringify(`${SCREEN} input[aria-label="Iterations"]`)})`,
      4000,
    );
    check("run options stay editable between runs", Boolean(iterationField), null);
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Iterations"]`, "3");
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Delay (ms)"]`, "400");
    await clickRun(ctx);

    const stepping = await waitFor(
      evaluate,
      `(() => {
        const screen = document.querySelector(${JSON.stringify(SCREEN)});
        return screen && screen.querySelectorAll("tbody tr").length >= 1 ? 1 : 0;
      })()`,
      15000,
    );
    check("the repeat run starts producing steps", Boolean(stepping), null);
    await clickButton(send, evaluate, "Pause", { root: `${SCREEN} button` });
    const paused = await snap(evaluate);
    const pausedCount = paused?.rows?.length ?? 0;
    check("pause offers resume instead of a second pause", Boolean(paused?.buttons?.includes("Resume")), {
      buttons: paused?.buttons ?? null,
    });
    await wait(2500);
    const held = await snap(evaluate);
    // Pause lets the request already in flight land, so one extra step is still a paused run.
    check(
      "a paused run stops starting new steps",
      held?.phase === "paused" && (held?.rows?.length ?? 0) <= pausedCount + 1,
      {
        before: pausedCount,
        after: held?.rows?.length ?? 0,
        phase: held?.phase ?? null,
      },
    );
    await clickButton(send, evaluate, "Resume", { root: `${SCREEN} button` });
    const resumed = await waitFor(
      evaluate,
      `(() => {
        const screen = document.querySelector(${JSON.stringify(SCREEN)});
        const rows = screen ? screen.querySelectorAll("tbody tr").length : 0;
        return rows > ${pausedCount} ? rows : 0;
      })()`,
      20000,
    );
    check("resuming continues the plan", Boolean(resumed), {
      pausedCount,
      resumedRows: resumed ?? null,
    });
    await clickButton(send, evaluate, "Stop", { root: `${SCREEN} button` });
    await wait(700);
    const stopped = await snap(evaluate);
    const stoppedRows = stopped?.rows?.length ?? 0;
    check("stopping keeps the steps that finished", stoppedRows > 0 && stoppedRows < 6, {
      rows: stoppedRows,
      planned: 6,
    });
    check("a stopped run can be started again", Boolean(stopped?.buttons?.includes("Run again")), {
      buttons: stopped?.buttons ?? null,
    });
    await shot("runner-stopped");

    // ------------------------------------------- the run keeps going off the main screen
    await clickRun(ctx);
    const started = await waitFor(
      evaluate,
      `document.querySelectorAll(${JSON.stringify(`${SCREEN} tbody tr`)}).length >= 1 ? 1 : 0`,
      15000,
    );
    check("the background run starts", Boolean(started), null);
    await clickAt(send, evaluate, `${SCREEN} button[aria-label="Close runner"]`, 0);
    const hidden = await waitFor(
      evaluate,
      `!document.querySelector(${JSON.stringify(SCREEN)}) && !!document.querySelector(${JSON.stringify(PILL)}) ? 1 : 0`,
      4000,
    );
    check("leaving the runner screen shows the workspace again", Boolean(hidden), null);
    const pillText = await evaluate(
      `document.querySelector(${JSON.stringify(PILL)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`,
    );
    check("the status bar reports the run that is still going", Boolean(pillText && /\/6/.test(pillText)), {
      pillText,
    });
    await wait(2500);
    const advanced = await evaluate(
      `(() => {
        const text = document.querySelector(${JSON.stringify(PILL)})?.innerText || "";
        const done = Number((text.match(/(\\d+)\\/6/) || [])[1] || 0);
        return done;
      })()`,
    );
    check("the run keeps producing steps while hidden", advanced > (Number((pillText.match(/(\d+)\/6/) || [])[1]) || 0), {
      seen: pillText,
      advanced,
    });
    await clickAt(send, evaluate, `${PILL} button`, 0);
    const returned = await waitFor(
      evaluate,
      `!!document.querySelector(${JSON.stringify(SCREEN)})`,
      4000,
    );
    const stillGoing = returned ? await snap(evaluate) : null;
    check("returning shows the steps gathered off screen", Boolean(returned) && (stillGoing?.rows?.length ?? 0) >= advanced, {
      rows: stillGoing?.rows?.length ?? null,
      advanced,
    });
    // The plan can finish while the report is hidden, and a finished run has no Stop button.
    if (stillGoing?.buttons?.includes("Stop")) {
      await settle(ctx);
      await clickButton(send, evaluate, "Stop", { root: `${SCREEN} button` });
      await wait(500);
    }

    // ---------------------------------- retries and stop-on-failure end the plan early
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Retries"]`, "1");
    const stopBox = await evaluate(
      `(() => {
        const labels = [...document.querySelectorAll(${JSON.stringify(SCREEN)} + " label")];
        return labels.findIndex(l => (l.innerText || "").includes("Stop on failure"));
      })()`,
    );
    check("the run offers stop-on-failure", typeof stopBox === "number" && stopBox >= 0, {
      stopBox,
    });
    if (typeof stopBox === "number" && stopBox >= 0) {
      await clickAt(send, evaluate, `${SCREEN} label`, stopBox);
      await wait(250);
    }
    await clickRun(ctx);
    const halted = await waitFor(
      evaluate,
      `document.body.innerText.includes("Run stopped") ? 1 : 0`,
      25000,
    );
    await wait(500);
    const early = await snap(evaluate);
    const earlyRows = early?.rows ?? [];
    check("stop-on-failure ends the plan at the first failed step", Boolean(halted) && earlyRows.length === 2, {
      rows: earlyRows.length,
      planned: 6,
      toast: early?.body?.match(/Run stopped[^·]*/)?.[0] ?? null,
    });
    check(
      "the retried step reports its attempts",
      /×2/.test(earlyRows[1]?.cells?.[1] ?? ""),
      { request: earlyRows[1]?.cells?.[1] ?? null },
    );
    await shot("runner-stop-on-failure");

    // ------------------------------------- saved runs, the diff between them, deleting
    const timed = await snap(evaluate);
    check(
      "the report shows avg, p50 and p95 over the steps that passed",
      /^avg .+ · p50 .+ · p95 .+/.test(timed?.timing ?? ""),
      { timing: timed?.timing ?? null },
    );

    const stored = runsLines(readDataFile).filter((entry) => entry.label === COLLECTION);
    check("every finished run is appended to the local runs file", stored.length >= 4, {
      stored: stored.length,
    });
    check(
      "a saved run holds timings and step summaries but no payload",
      stored.every(
        (entry) =>
          Number.isFinite(entry.stats?.avgMs) &&
          Array.isArray(entry.steps) &&
          entry.steps.length > 0 &&
          !("envelope" in entry) &&
          !("body" in entry) &&
          !("headers" in entry),
      ),
      { keys: stored[0] ? Object.keys(stored[0]).sort() : null },
    );

    await settle(ctx);
    await clickAt(send, evaluate, '[data-runner-view="runs"]', 0);
    const listed = await waitFor(
      evaluate,
      `document.querySelectorAll('[data-runner-runs] [data-saved-run]').length ? 1 : 0`,
      6000,
    );
    let r = await snapRuns(evaluate);
    const savedCount = r?.saved?.length ?? 0;
    check("the Runs segment lists the saved runs", Boolean(listed) && savedCount >= 4, {
      saved: savedCount,
      label: r?.label ?? null,
    });
    check(
      "the segment count agrees with the rows",
      Number((r?.label?.match(/\((\d+)\)/) || [])[1] ?? -1) === savedCount,
      { label: r?.label ?? null, saved: savedCount },
    );
    const newest = r?.saved?.[0];
    check(
      "a row carries its steps, average and the marker for the run on screen",
      Boolean(
        newest &&
          /^\d+\/\d+$/.test(newest.cells?.[3] ?? "") &&
          (newest.cells?.[5] ?? "—") !== "—" &&
          newest.cells?.[6] === "—" &&
          newest.cells?.[2]?.includes("this run"),
      ),
      { cells: newest?.cells ?? null },
    );
    check(
      "the row title names the outcome the report only hinted at",
      Boolean(newest?.title?.includes(COLLECTION)),
      { title: newest?.title ?? null },
    );

    const CHECKBOX = "[data-runner-runs] [data-saved-run] input[type=checkbox]";
    await clickAt(send, evaluate, CHECKBOX, 0);
    await wait(400);
    const half = await snapRuns(evaluate);
    check("one tick alone cannot be compared", !half?.diff && half?.saved?.[0]?.checked === true, {
      diff: Boolean(half?.diff),
      checked: half?.saved?.[0]?.checked ?? null,
    });
    await clickAt(send, evaluate, CHECKBOX, 1);
    const withDiff = await waitFor(
      evaluate,
      `!!document.querySelector("[data-run-diff]") ? 1 : 0`,
      6000,
    );
    r = await snapRuns(evaluate);
    const diff = r?.diff ?? null;
    check(
      "two ticks produce a step-by-step comparison",
      Boolean(withDiff) && (diff?.rows?.length ?? 0) > 0,
      { rows: diff?.rows?.length ?? null, head: diff?.head ?? null },
    );
    check(
      "the diff header puts the earlier run as the baseline",
      /\S.+ → \S.+/.test(diff?.head ?? "") && /avg .+ → .+/.test(diff?.head ?? ""),
      { head: diff?.head ?? null },
    );
    const diffRows = diff?.rows ?? [];
    const comparable = diffRows.filter((cells) => /→/.test(cells[1] ?? ""));
    const oneSided = diffRows.filter((cells) => /^only in (baseline|this run)$/.test(cells[1] ?? ""));
    check(
      "every diff row compares one request side by side or names the missing side",
      diffRows.length > 0 &&
        comparable.length > 0 &&
        comparable.length + oneSided.length === diffRows.length &&
        diffRows.every(
          (cells) =>
            cells.length === 5 &&
            /→/.test(cells[2] ?? "") &&
            /→/.test(cells[4] ?? ""),
        ),
      {
        rows: diffRows.length,
        comparable: comparable.length,
        oneSided: oneSided.length,
        first: diffRows[0] ?? null,
        odd: diffRows.find(
          (cells) =>
            cells.length !== 5 ||
            !(/→/.test(cells[2] ?? "") && /→/.test(cells[4] ?? "")) ||
            (!/→/.test(cells[1] ?? "") && !/^only in (baseline|this run)$/.test(cells[1] ?? "")),
        ) ?? null,
      },
    );
    check(
      "the comparison says which conditions changed",
      Boolean(
        diff?.notes &&
          /retries|iterations|delay|stop on failure|plan|environment|scope/.test(diff.notes),
      ),
      { notes: diff?.notes ?? null },
    );
    const deltas = (r?.saved ?? []).map((row) => row.cells?.[6] ?? "");
    check(
      "the candidate row shows how far its average moved",
      deltas.some((text) => /[+−±]/.test(text)),
      { deltas },
    );
    await shot("runner-runs-diff");

    await clickAt(send, evaluate, CHECKBOX, 0);
    const dropped = await waitFor(
      evaluate,
      `!document.querySelector("[data-run-diff]") ? 1 : 0`,
      4000,
    );
    check("dropping a tick takes the comparison away", Boolean(dropped), {
      notes: (await snapRuns(evaluate))?.diff?.notes ?? null,
    });

    const keptId = (await snapRuns(evaluate))?.saved?.[1]?.id ?? null;
    await clickAt(send, evaluate, '[data-runner-runs] [data-saved-run] button[title="Delete this saved run"]', 0);
    const oneFewer = await waitFor(
      evaluate,
      `document.querySelectorAll('[data-runner-runs] [data-saved-run]').length === ${savedCount - 1} ? 1 : 0`,
      8000,
    );
    const afterDelete = await snapRuns(evaluate);
    const fileAfterDelete = runsLines(readDataFile).filter(
      (entry) => entry.label === COLLECTION,
    ).length;
    check(
      "a single saved run can be deleted",
      Boolean(oneFewer) &&
        (afterDelete?.saved?.length ?? -1) === savedCount - 1 &&
        afterDelete?.saved?.some((row) => row.id === keptId) === true,
      {
        before: savedCount,
        after: afterDelete?.saved?.length ?? null,
        kept: keptId,
      },
    );
    check(
      "the deleted run is gone from the file as well",
      fileAfterDelete === (afterDelete?.saved?.length ?? -1),
      { rows: afterDelete?.saved?.length ?? null, file: fileAfterDelete },
    );

    await clickAt(send, evaluate, "[data-clear-runs]", 0);
    const asked = await waitFor(
      evaluate,
      `!!document.querySelector('[role="dialog"][aria-label="Clear saved runs?"]')`,
      5000,
    );
    check("clearing every run asks first", Boolean(asked), null);
    if (asked) {
      await clickButton(send, evaluate, "Clear saved runs", { root: '[role="dialog"] button' });
    }
    const emptied = await waitFor(
      evaluate,
      `!document.querySelector('[data-runner-runs] [data-saved-run]') ? 1 : 0`,
      8000,
    );
    const cleared = await snapRuns(evaluate);
    check(
      "clear removes every saved run of the collection",
      Boolean(emptied) && Boolean(cleared?.empty?.includes("Nothing saved yet")),
      { empty: cleared?.empty ?? null, asked: Boolean(asked) },
    );
    check(
      "the runs file keeps nothing for this collection",
      runsLines(readDataFile).every((entry) => entry.label !== COLLECTION),
      { left: runsLines(readDataFile).length },
    );
    const clearDisabled = await evaluate(
      `document.querySelector("[data-clear-runs]")?.disabled ?? null`,
    );
    check("an empty list cannot be cleared again", clearDisabled === true, {
      clearDisabled,
    });

    await clickAt(send, evaluate, '[data-runner-view="report"]', 0);
    const back = await waitFor(
      evaluate,
      `!document.querySelector("[data-runner-runs]") && document.querySelectorAll(${JSON.stringify(
        `${SCREEN} tbody tr`,
      )}).length ? 1 : 0`,
      5000,
    );
    const report = await snap(evaluate);
    check(
      "the report is still there after the detour through saved runs",
      Boolean(back) && (report?.rows?.length ?? 0) === 2,
      { rows: report?.rows?.length ?? null, timing: report?.timing ?? null },
    );

    // ------------------------------------------- a slow step so lanes have something to overlap on
    await clickAt(send, evaluate, `${SCREEN} button[aria-label="Close runner"]`, 0);
    await wait(300);
    if (!(await addRequest(ctx, `${origin}${SLOW_PATH}`))) {
      await shot("runner-no-slow-request");
      return;
    }
    await clickAt(send, evaluate, `${PILL} button`, 0);
    const reopened = await waitFor(
      evaluate,
      `document.querySelector(${JSON.stringify('[data-runner-plan-panel] [data-runner-plan] + p')})?.innerText.includes("3/3") ? 1 : 0`,
      6000,
    );
    check("the new request joins the plan of the run still open", Boolean(reopened), {
      plan: await evaluate(
        `document.querySelector(${JSON.stringify('[data-runner-plan-panel] [data-runner-plan] + p')})?.innerText ?? null`,
      ),
    });

    // Retries and stop-on-failure from the earlier section would hide how the lanes behave.
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Retries"]`, "0");
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Delay (ms)"]`, "0");
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Iterations"]`, "3");
    const stopTicked = await evaluate(`(() => {
      const labels = [...document.querySelectorAll(${JSON.stringify(SCREEN)} + " label")];
      const hit = labels.find(l => (l.innerText || "").includes("Stop on failure"));
      return hit ? !!hit.querySelector("input[type=checkbox]")?.checked : null;
    })()`);
    if (stopTicked) {
      await toggleOption(ctx, "Stop on failure");
    }
    const optionsNow = await evaluate(`(() => {
      const read = (label) =>
        document.querySelector(${JSON.stringify(SCREEN)} + " input[aria-label='" + label + "']")?.value ?? null;
      const labels = [...document.querySelectorAll(${JSON.stringify(SCREEN)} + " label")];
      const stop = labels.find((l) => (l.innerText || "").includes("Stop on failure"));
      return {
        iterations: read("Iterations"),
        delay: read("Delay (ms)"),
        retries: read("Retries"),
        parallel: read("Parallel"),
        stop: stop?.querySelector("input[type=checkbox]")?.checked ?? null,
      };
    })()`);
    check(
      "the run options were put back to a plain repeat",
      optionsNow?.iterations === "3" &&
        optionsNow?.delay === "0" &&
        optionsNow?.retries === "0" &&
        optionsNow?.stop === false,
      optionsNow,
    );

    // ---------------------------------------------------------- one lane, then three
    // The record is written by the app as the run joins, so the file is polled rather than read
    // the instant a toast appears.
    const newestRun = async (expected) => {
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const saved = runsLines(readDataFile).filter((entry) => entry.label === COLLECTION);
        if (saved.length >= expected) {
          return saved.at(-1) ?? null;
        }
        await wait(200);
      }
      return null;
    };
    const stepsOf = (record, needle) =>
      (record?.steps ?? []).filter((step) => (step.url || "").includes(needle));

    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Parallel"]`, "1");
    await wait(300);
    const serial = await snap(evaluate);
    check("a single lane gets no parallel warning", !serial?.lanes, {
      lanes: serial?.lanes ?? null,
    });
    slow.peak = 0;
    await clickRun(ctx);
    const serialDone = await waitFor(
      evaluate,
      `document.body.innerText.includes("Run finished") ? 1 : 0`,
      30000,
    );
    await wait(400);
    const serialSnap = await snap(evaluate);
    const serialRecord = await newestRun(1);
    check(
      "three repeats of three requests produce nine steps",
      Boolean(serialDone) && (serialSnap?.rows?.length ?? 0) === 9,
      { rows: serialSnap?.rows?.length ?? null, phase: serialSnap?.phase ?? null },
    );
    check("one lane never keeps two requests in flight", slow.peak === 1, { peak: slow.peak });
    check(
      "a single-lane run records that",
      serialRecord?.options?.concurrency === 1 && (serialRecord?.steps?.length ?? 0) === 9,
      { options: serialRecord?.options ?? null, steps: serialRecord?.steps?.length ?? null },
    );

    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Parallel"]`, "9");
    await wait(300);
    const capped = await evaluate(
      `document.querySelector(${JSON.stringify(`${SCREEN} input[aria-label="Parallel"]`)})?.value ?? null`,
    );
    check("the lane count stops at the transport permit limit", capped === "6", { capped });
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Parallel"]`, "4");
    await wait(300);
    const overLapped = await snap(evaluate);
    check(
      "more lanes than steps says fewer lanes will start",
      /Only 3 iterations planned/.test(overLapped?.lanes ?? ""),
      { lanes: overLapped?.lanes ?? null },
    );
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Parallel"]`, "3");
    await wait(300);
    const warned = await snap(evaluate);
    check(
      "three lanes warn that the variables they write are shared",
      /3 iterations run at once/.test(warned?.lanes ?? "") &&
        /Variables are shared/.test(warned?.lanes ?? ""),
      { lanes: warned?.lanes ?? null },
    );
    slow.peak = 0;
    await clickRun(ctx);
    const parallelDone = await waitFor(
      evaluate,
      `document.body.innerText.includes("Run finished") ? 1 : 0`,
      30000,
    );
    await wait(400);
    const parallelSnap = await snap(evaluate);
    const parallelRecord = await newestRun(2);
    const parallelSlow = stepsOf(parallelRecord, "/slow");
    check(
      "the parallel run covers the same plan",
      Boolean(parallelDone) &&
        (parallelSnap?.rows?.length ?? 0) === 9 &&
        parallelRecord?.options?.concurrency === 3,
      {
        rows: parallelSnap?.rows?.length ?? null,
        concurrency: parallelRecord?.options?.concurrency ?? null,
      },
    );
    check("lanes really reach the server at the same time", slow.peak >= 2, {
      peak: slow.peak,
    });
    check(
      "every slow step still waits its own latency",
      parallelSlow.length === 3 &&
        parallelSlow.every((step) => step.timeMs >= 300) &&
        new Set(parallelSlow.map((step) => step.iteration)).size === 3,
      { slow: parallelSlow.map((step) => [step.iteration, step.timeMs]) },
    );
    const parallelStepSum = (parallelRecord?.steps ?? []).reduce(
      (sum, step) => sum + (step.timeMs || 0),
      0,
    );
    check(
      "the run took less wall time than its steps add up to",
      parallelStepSum > 0 && (parallelRecord?.stats?.durationMs ?? Infinity) < parallelStepSum * 0.75,
      { durationMs: parallelRecord?.stats?.durationMs ?? null, stepSumMs: parallelStepSum },
    );
    await shot("runner-parallel");

    // ------------------------------------------------------- exports written to disk
    const exportDir = join(dataDir, EXPORT_DIR);
    const savedSettings = () => {
      try {
        return JSON.parse(readDataFile("settings.json") ?? "{}");
      } catch {
        return null;
      }
    };
    /** Settings reach the file through an async save, so each write is waited for in turn. */
    const storedIs = async (predicate, ms = 4000) => {
      const deadline = Date.now() + ms;
      for (;;) {
        if (predicate(savedSettings())) {
          return true;
        }
        if (Date.now() > deadline) {
          return false;
        }
        await wait(150);
      }
    };
    await clickAt(send, evaluate, 'button[aria-label="Settings"]', 0);
    const settingsOpen = await waitFor(
      evaluate,
      `!!document.querySelector('[role="dialog"] input[aria-label="Default save folder"]')`,
      6000,
    );
    check("settings offer a default save folder", Boolean(settingsOpen), null);
    if (settingsOpen) {
      await reveal(ctx, '[role="dialog"] input[aria-label="Default save folder"]');
      await typeInto(send, evaluate, '[role="dialog"] input[aria-label="Default save folder"]', exportDir);
      // Enter blurs the field, which is what commits the folder; a dialog close may not.
      await pressKey(send, "Enter", "Enter");
      await storedIs((s) => s?.defaultSavePath === exportDir);
      await reveal(ctx, '[role="dialog"] input[aria-label="Save without asking"]');
      await clickAt(send, evaluate, '[role="dialog"] input[aria-label="Save without asking"]', 0);
      // The folder write and the checkbox write are one blur-and-click apart, which is how a
      // lost update would show up: the second write must not put the folder back to empty.
      const bothStored = await storedIs(
        (s) => s?.saveWithoutPrompt === true && s?.defaultSavePath === exportDir,
      );
      check(
        "the folder survives the write that follows it",
        bothStored,
        { stored: savedSettings() },
      );
      await clickAt(send, evaluate, '[role="dialog"] button[aria-label="Close dialog"]', 0);
    }
    const settingsClosed = await waitFor(
      evaluate,
      `!document.querySelector('[role="dialog"]') ? 1 : 0`,
      5000,
    );
    check(
      "one-click saving points at the folder the spec chose",
      savedSettings()?.saveWithoutPrompt === true &&
        savedSettings()?.defaultSavePath === exportDir,
      { stored: savedSettings() },
    );
    check("the run report is still open behind settings", Boolean(await snap(evaluate)), null);

    // A native save dialog would hang the harness, so the byte-level checks only run once the
    // spec has really switched one-click saving on.
    if (settingsOpen && settingsClosed && savedSettings()?.saveWithoutPrompt === true) {
      await settle(ctx);
      await reveal(ctx, '[data-export="report-csv"]');
      await clickAt(send, evaluate, '[data-export="report-csv"]', 0);
      const csvToasts = await watchToasts(evaluate);
      await wait(600);
      const csvName = exportFiles(dataDir, ".csv").at(-1) ?? null;
      const csvText = csvName ? readFileSync(join(exportDir, csvName), "utf8") : null;
      const csvLines = csvText
        ? csvText.replace(/^\uFEFF/, "").replace(/\r\n$/, "").split("\r\n")
        : [];
      check(
        "the report exports one row per step",
        Boolean(csvName) &&
          csvLines[0] === CSV_HEADER &&
          csvLines.length === 10 &&
          /Exported 1 run/.test(csvToasts.join(" | ")),
        { csvName, lines: csvLines.length, toasts: csvToasts },
      );
      check(
        "the export starts with a byte-order mark so a spreadsheet reads it",
        csvText?.charCodeAt(0) === 0xfeff,
        { first: csvText ? csvText.charCodeAt(0) : null },
      );
      const slowCells = csvLines
        .slice(1)
        .map((line) => line.split(","))
        .filter((cells) => cells[5]?.includes("/slow"));
      check(
        "the url column keeps the stored url while the status shows the redirect landed",
        slowCells.length === 3 &&
          slowCells.every((cells) => cells[5]?.endsWith(SLOW_PATH) && cells[6] === "200"),
        { slow: slowCells.map((cells) => [cells[5], cells[6]]) },
      );
      check(
        "the export names the run it came from",
        csvName?.startsWith("Runner QA-run-") === true && /-run-\d{8}-\d{9}\.csv$/.test(csvName ?? ""),
        { csvName },
      );

      await settle(ctx);
      await reveal(ctx, '[data-export="report-json"]');
      await clickAt(send, evaluate, '[data-export="report-json"]', 0);
      await watchToasts(evaluate);
      await wait(600);
      const jsonName = exportFiles(dataDir, ".json").at(-1) ?? null;
      let jsonDoc = null;
      try {
        jsonDoc = jsonName ? JSON.parse(readFileSync(join(exportDir, jsonName), "utf8")) : null;
      } catch {
        jsonDoc = null;
      }
      check(
        "the json export is a shaped run document",
        jsonDoc?.format === "nixman-run-export" &&
          jsonDoc?.version === 1 &&
          jsonDoc?.runs?.length === 1 &&
          jsonDoc.runs[0]?.options?.concurrency === 3 &&
          jsonDoc.runs[0]?.steps?.length === 9,
        {
          jsonName,
          format: jsonDoc?.format ?? null,
          runs: jsonDoc?.runs?.length ?? null,
          concurrency: jsonDoc?.runs?.[0]?.options?.concurrency ?? null,
        },
      );
      check(
        "the json export carries no response payload",
        (jsonDoc?.runs?.[0]?.steps ?? []).every(
          (step) => !("body" in step) && !("headers" in step) && !("envelope" in step),
        ),
        { keys: jsonDoc?.runs?.[0]?.steps?.[0] ? Object.keys(jsonDoc.runs[0].steps[0]).sort() : null },
      );

      await clickAt(send, evaluate, '[data-runner-view="runs"]', 0);
      const bothListed = await waitFor(
        evaluate,
        `document.querySelectorAll('[data-runner-runs] [data-saved-run]').length === 2 ? 1 : 0`,
        6000,
      );
      await settle(ctx);
      await reveal(ctx, '[data-export="runs-csv"]');
      await clickAt(send, evaluate, '[data-export="runs-csv"]', 0);
      await watchToasts(evaluate);
      await wait(600);
      const allName = exportFiles(dataDir, ".csv").at(-1) ?? null;
      const allText = allName ? readFileSync(join(exportDir, allName), "utf8") : null;
      const allLines = allText ? allText.replace(/^\uFEFF/, "").replace(/\r\n$/, "").split("\r\n") : [];
      check(
        "the runs tab exports every saved run when none is ticked",
        Boolean(bothListed) && allName !== csvName && allLines.length === 19,
        { allName, lines: allLines.length, listed: Boolean(bothListed) },
      );

      // The QA profile is shared with the other specs, so prompting is handed back as found.
      await clickAt(send, evaluate, 'button[aria-label="Settings"]', 0);
      if (
        await waitFor(
          evaluate,
          `!!document.querySelector('[role="dialog"] input[aria-label="Save without asking"]')`,
          6000,
        )
      ) {
        await reveal(ctx, '[role="dialog"] input[aria-label="Save without asking"]');
        const stillOn = await evaluate(
          `document.querySelector('[role="dialog"] input[aria-label="Save without asking"]')?.checked ?? null`,
        );
        check("the saving setting round-trips through the store", stillOn === true, { stillOn });
        await clickAt(send, evaluate, '[role="dialog"] input[aria-label="Save without asking"]', 0);
        await reveal(ctx, '[role="dialog"] input[aria-label="Default save folder"]');
        await typeInto(send, evaluate, '[role="dialog"] input[aria-label="Default save folder"]', " ");
        // Enter blurs the field, which is what commits the folder; a dialog close may not.
        await pressKey(send, "Enter", "Enter");
        await wait(400);
      }
      await clickAt(send, evaluate, '[role="dialog"] button[aria-label="Close dialog"]', 0).catch(
        () => null,
      );
      await waitFor(evaluate, `!document.querySelector('[role="dialog"]') ? 1 : 0`, 5000);
      const handed = savedSettings();
      check(
        "the save settings are handed back as the other specs expect them",
        handed?.saveWithoutPrompt === false && handed?.defaultSavePath === "",
        { stored: handed },
      );
    }
    await wait(400);

    // ------------------------------------------------ the regression gate against a baseline
    await clickAt(send, evaluate, "[data-runner-runs] [data-saved-run] button[data-run-baseline]", 0);
    const marked = await waitFor(
      evaluate,
      `!!document.querySelector("[data-run-baseline-flag]") ? 1 : 0`,
      5000,
    );
    r = await snapRuns(evaluate);
    check(
      "a saved run can be marked as the regression baseline",
      Boolean(marked) && r?.saved?.[0]?.baseline === true && /Baseline: /.test(r?.gateNote ?? ""),
      { marked: r?.saved?.[0]?.baseline ?? null, note: r?.gateNote ?? null },
    );
    const baselineTitle = r?.saved?.[0]?.title ?? null;
    // A step is only identifiable by its plan slot once the redirect has overwritten the url in
    // the row title, so the keys come from the baseline record the app itself saved.
    const baselineId = r?.saved?.[0]?.id ?? null;
    const baselineRecord = runsLines(readDataFile).find((entry) => entry.id === baselineId) ?? null;
    const slotKey = (step) => `${step.iteration}:${step.requestId}`;
    const slowKeys = new Set(
      (baselineRecord?.steps ?? []).filter((step) => (step.url || "").includes("/slow")).map(slotKey),
    );
    const quickKeys = new Set(
      (baselineRecord?.steps ?? []).filter((step) => !(step.url || "").includes("/slow")).map(slotKey),
    );
    check(
      "the baseline holds the slow steps and the quick ones beside them",
      slowKeys.size === 3 && quickKeys.size === 6,
      { baselineId, slow: [...slowKeys], quick: [...quickKeys] },
    );

    await clickAt(send, evaluate, '[data-runner-view="report"]', 0);
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Parallel"]`, "1");
    await wait(300);
    slowHoldMs = 900;
    await clickRun(ctx);
    const slowerDone = await waitFor(
      evaluate,
      `document.body.innerText.includes("Run finished") ? 1 : 0`,
      30000,
    );
    await wait(500);
    const gated = await snap(evaluate);
    const gatedRows = gated?.rows ?? [];
    const slowRows = gatedRows.filter((row) => slowKeys.has(row.rowId));
    const quickRows = gatedRows.filter((row) => quickKeys.has(row.rowId));
    const gate = (gated?.gate ?? "").match(/(\d+) slower · (\d+) faster of (\d+) vs baseline/);
    check("the slower run repeats the same plan", Boolean(slowerDone) && gatedRows.length === 9, {
      rows: gatedRows.length,
      phase: gated?.phase ?? null,
    });
    check(
      "every step that crossed both gates is flagged",
      slowRows.length === 3 && slowRows.every((row) => row.regression === "regressed"),
      { slow: slowRows.map((row) => [row.cells?.[3], row.regression]) },
    );
    check(
      "a step that stayed as quick as it was does not get flagged",
      quickRows.length === 6 && quickRows.every((row) => row.regression !== "regressed"),
      { quick: quickRows.map((row) => [row.cells?.[3], row.regression]) },
    );
    check(
      "the gate chip counts the steps it judged",
      Boolean(gate) && Number(gate[1]) >= 3 && Number(gate[3]) >= 6,
      { gate: gated?.gate ?? null, baselineTitle },
    );
    check(
      "the flagged run still records one lane",
      (await newestRun(3))?.options?.concurrency === 1,
      { options: (await newestRun(3))?.options ?? null },
    );
    await shot("runner-regression");

    await clickAt(send, evaluate, '[data-runner-view="runs"]', 0);
    const threeSaved = await waitFor(
      evaluate,
      `document.querySelectorAll('[data-runner-runs] [data-saved-run]').length === 3 ? 1 : 0`,
      6000,
    );
    await clickAt(send, evaluate, "[data-runner-runs] [data-saved-run] input[type=checkbox]", 0);
    await clickAt(send, evaluate, "[data-runner-runs] [data-saved-run] input[type=checkbox]", 1);
    const rediffed = await waitFor(
      evaluate,
      `!!document.querySelector("[data-run-diff]") ? 1 : 0`,
      6000,
    );
    r = await snapRuns(evaluate);
    check(
      "the slower run lines up against the parallel one step by step",
      Boolean(threeSaved && rediffed) && (r?.diff?.rows?.length ?? 0) === 9,
      { rows: r?.diff?.rows?.length ?? null, saved: r?.saved?.length ?? null },
    );
    check(
      "the diff says the lane count changed between them",
      /parallel 3 → 1/.test(r?.diff?.notes ?? ""),
      { notes: r?.diff?.notes ?? null },
    );
    check(
      "the diff carries the same slower verdicts",
      (r?.diff?.flagged ?? []).filter((state) => state === "regressed").length >= 3,
      { flagged: r?.diff?.flagged ?? null },
    );

    // ---------------------------------------- stop cancels every lane, not only the first
    // Six iterations on two lanes leaves a queued half that can never be reached, while the
    // sends already on the wire are allowed to land.
    await clickAt(send, evaluate, '[data-runner-view="report"]', 0);
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Iterations"]`, "6");
    await typeInto(send, evaluate, `${SCREEN} input[aria-label="Parallel"]`, "2");
    await wait(300);
    slow.peak = 0;
    const plannedSteps = 18;
    await clickRun(ctx);
    const inFlight = await waitFor(
      evaluate,
      `document.querySelector(${JSON.stringify(SCREEN)})?.querySelector("footer")?.innerText.includes("in flight") ? 1 : 0`,
      15000,
    );
    const midRows = (await snap(evaluate))?.rows?.length ?? 0;
    check("the footer counts the sends that are in flight", Boolean(inFlight), {
      midRows,
      peak: slow.peak,
    });
    const stopAt = Date.now();
    await clickButton(send, evaluate, "Stop", { root: `${SCREEN} button` });
    const stoppedToast = await waitFor(
      evaluate,
      `document.body.innerText.includes("Run stopped") ? 1 : 0`,
      20000,
    );
    const stopLatencyMs = Date.now() - stopAt;
    const rowsAtStop = (await snap(evaluate))?.rows?.length ?? 0;
    await wait(1600);
    const afterStop = await snap(evaluate);
    const finalRows = afterStop?.rows?.length ?? 0;
    const stoppedRecord = await newestRun(4);
    check(
      "stop ends the run instead of walking its remaining steps",
      Boolean(stoppedToast) && finalRows >= midRows && finalRows < plannedSteps,
      { midRows, rowsAtStop, finalRows, plannedSteps },
    );
    check(
      "every lane answers the stop, not only the first",
      stopLatencyMs < 3000,
      { stopLatencyMs, laneHoldMs: slowHoldMs },
    );
    check(
      "no lane keeps going after the stop",
      (afterStop?.phase ?? "").startsWith("stopped") && rowsAtStop === finalRows,
      { phase: afterStop?.phase ?? null, rowsAtStop, finalRows },
    );
    check(
      "the stopped run is saved with its lanes and its landed steps",
      stoppedRecord?.outcome === "stopped" &&
        stoppedRecord?.options?.concurrency === 2 &&
        stoppedRecord?.options?.iterations === 6 &&
        (stoppedRecord?.steps?.length ?? -1) === finalRows,
      {
        outcome: stoppedRecord?.outcome ?? null,
        options: stoppedRecord?.options ?? null,
        steps: stoppedRecord?.steps?.length ?? null,
        finalRows,
      },
    );
    slowHoldMs = 0;
    await shot("runner-stopped-lanes");
  } finally {
    await teardown(ctx).catch(() => null);
    server.close();
  }
}
