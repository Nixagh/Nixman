import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { startGrpcPeer } from "../grpc-peer.mjs";

export const name = "grpc";

/**
 * End-to-end coverage for the gRPC request pane on a real build: a .proto saved on the
 * collection must compile into a service/method picker, unary and server-streaming calls must
 * render their messages while the stream is still open, headers and trailers must stay
 * separate, a non-OK gRPC status must arrive as a result instead of an error, cancelling must
 * keep what was already received, and a client-streaming method must not be invocable.
 * The peer is a real cleartext-HTTP/2 gRPC server started here (scripts/ui-qa/grpc-peer.mjs)
 * so the framing, the trailing grpc-status and the stream timing are all controlled by this
 * spec, mirroring the h2 fake server in crates/nixman-core/tests/grpc_transport.rs.
 */

const COLLECTION = "gRPC QA";
const PROTO_FILE = "echo.proto";

/** One line on purpose: the harness types into the editor and indentation adds nothing. */
const PROTO =
  'syntax = "proto3"; package qa; service Echo { rpc Unary(Req) returns (Res); ' +
  "rpc Stream(Req) returns (stream Res); rpc Fail(Req) returns (Res); " +
  "rpc Push(stream Req) returns (Res); } " +
  "message Req { string name = 1; int32 count = 2; } " +
  "message Res { string text = 1; int32 seq = 2; }";

const PANE = '[aria-label="gRPC response"]';
const MESSAGES = '[role="log"][aria-label="gRPC messages"]';
const URL_FIELD = '[aria-label="Request URL"]';
const MESSAGE_FIELD = '[aria-label="gRPC request message"]';
const INVOKE = 'button[aria-label="Invoke gRPC method"]';
const TOOLBAR_INVOKE = 'button[aria-label="Invoke gRPC request"]';
const DEADLINE = 'input[aria-label="gRPC deadline in milliseconds"]';
const SERVICE_TRIGGER = 'button[aria-label="gRPC service"]';
const METHOD_TRIGGER = 'button[aria-label="gRPC method"]';
const MENU_ITEMS = '[role="menuitem"], [role="submenu"], [role="menuitemradio"]';

/** Hoisted so a selector never has to nest inside another template substitution. */
const PANE_BUTTONS = `${PANE} button`;
const PANE_ROWS = `${PANE} table tbody tr`;

const flat = (value) => (value ?? "").replace(/\s+/g, " ").trim();

const snap = (evaluate) =>
  evaluate(`(() => {
    const flat = (value) => (value ?? "").replace(/\\s+/g, " ").trim();
    const pane = document.querySelector(${JSON.stringify(PANE)});
    const list = document.querySelector(${JSON.stringify(MESSAGES)});
    const rows = list ? [...list.querySelectorAll("[data-grpc-message-row]")] : [];
    const pressed = [...document.querySelectorAll(${JSON.stringify(PANE_BUTTONS)})]
      .find((button) => button.getAttribute("aria-pressed") === "true");
    const control = (selector) => {
      const el = document.querySelector(selector);
      return el ? { disabled: el.disabled, title: el.getAttribute("title") } : null;
    };
    return {
      pane: flat(pane?.innerText),
      header: flat(pane?.firstElementChild?.innerText),
      status: flat(document.querySelector("[data-grpc-status]")?.innerText),
      rows: rows.length,
      rowText: rows.map((row) => flat(row.innerText)).join(" ~ ").slice(0, 320),
      section: flat(pressed?.innerText),
      table: [...document.querySelectorAll(${JSON.stringify(PANE_ROWS)})]
        .map((row) => flat(row.innerText))
        .join(" ~ "),
      selected: document.querySelector('[aria-label="Selected gRPC message"]')?.textContent ?? null,
      invoke: control(${JSON.stringify(INVOKE)}),
      toolbar: control(${JSON.stringify(TOOLBAR_INVOKE)}),
      cancel: [...document.querySelectorAll("button")].some(
        (button) => flat(button.textContent) === "Cancel",
      ),
    };
  })()`);

/** Waits for the status pill to read exactly this, which is how each call is settled. */
const waitStatus = (evaluate, expected, timeoutMs = 20000) =>
  waitForStatus(evaluate, expected, timeoutMs);

async function waitForStatus(evaluate, expected, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = flat(await evaluate(`document.querySelector("[data-grpc-status]")?.innerText ?? null`));
    if (status === expected) {
      return status;
    }
    if (Date.now() > deadline) {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const fieldText = (evaluate, selector) =>
  evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    return el.tagName === "INPUT" ? el.value : el.textContent;
  })()`);

/** Radix puts the list in a portal, so both menu roles are searched before clicking. */
const openMenu = async ({ clickAt, evaluate, send, waitFor }, selector) => {
  await clickAt(send, evaluate, selector, 0);
  return waitFor(evaluate, `!!document.querySelector('[role="menu"] ${MENU_ITEMS}')`, 5000);
};

const pickMenu = async ({ clickButton, evaluate, send, waitFor }, text) => {
  await clickButton(send, evaluate, text, { exact: false, root: MENU_ITEMS });
  return waitFor(evaluate, `!document.querySelector('[role="menu"]')`, 4000);
};

/** Types into an editor surface and confirms the text landed, retrying a focus miss. */
const typeIntoField = async (ctx, selector, text) => {
  const { evaluate, send, typeInto, waitFor, wait } = ctx;
  if (!(await waitFor(evaluate, `!!document.querySelector(${JSON.stringify(selector)})`, 12000))) {
    return null;
  }
  let seen = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await typeInto(send, evaluate, selector, text);
    seen = await fieldText(evaluate, selector);
    if (flat(seen) === text) {
      return text;
    }
    await wait(250);
  }
  return seen;
};

/** The active editor tab is the only one whose class list carries the plain text token. */
const activeTabExpression = (label) =>
  `(() => {
    const button = [...document.querySelectorAll("button")].find(
      (b) => (b.textContent || "").trim().replace(/\\s+/g, " ").startsWith(${JSON.stringify(label)}));
    return Boolean(button && button.className.split(/\\s+/).includes("text-[var(--text)]"));
  })()`;

const setEditorTab = async (ctx, label) => {
  const { clickButton, evaluate, send, waitFor } = ctx;
  await clickButton(send, evaluate, label, { exact: false });
  return waitFor(evaluate, `${activeTabExpression(label)} ? 1 : 0`, 5000);
};

const collectionFile = (dataDir) => {
  const dir = join(dataDir, "library", "collections");
  if (!existsSync(dir)) {
    return null;
  }
  for (const file of readdirSync(dir)) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, file), "utf8"));
      if (parsed.name === COLLECTION) {
        return parsed;
      }
    } catch {
      /* unreadable or unrelated file */
    }
  }
  return null;
};

/** Clicks a response section and returns the snapshot with that section pressed. */
const showSection = async (ctx, label) => {
  const { clickButton, evaluate, send, waitFor } = ctx;
  await clickButton(send, evaluate, label, { exact: false, root: `${PANE} button` });
  await waitFor(
    evaluate,
    `[...document.querySelectorAll(${JSON.stringify(PANE_BUTTONS)})].some(
      (b) => b.getAttribute("aria-pressed") === "true" &&
        (b.textContent || "").trim().startsWith(${JSON.stringify(label)})) ? 1 : 0`,
    4000,
  );
  return snap(evaluate);
};

const pickMethod = async (ctx, method) => {
  const { check, evaluate, waitFor } = ctx;
  if (!(await openMenu(ctx, METHOD_TRIGGER))) {
    check(`the method picker opens for ${method}`, false, null);
    return false;
  }
  await pickMenu(ctx, method);
  const chosen = await waitFor(
    evaluate,
    `document.querySelector(${JSON.stringify(METHOD_TRIGGER)})?.textContent.includes(${JSON.stringify(method)}) ? 1 : 0`,
    6000,
  );
  check(`the method picker switches to ${method}`, Boolean(chosen), null);
  return Boolean(chosen);
};

/** Sets the message body and presses Invoke; the caller decides how to watch the result. */
const invokeWith = async (ctx, message) => {
  const { check, clickAt, evaluate, send } = ctx;
  await setEditorTab(ctx, "Message");
  const typed = await typeIntoField(ctx, MESSAGE_FIELD, message);
  check(`the message body reaches the editor (${message})`, flat(typed) === message, { typed });
  await clickAt(send, evaluate, INVOKE, 0);
  await new Promise((resolve) => setTimeout(resolve, 150));
};

const openGrpcRequest = async (ctx, origin) => {
  const { check, clickAt, clickButton, evaluate, send, shot, typeInto, waitFor, wait } = ctx;

  await clickAt(send, evaluate, 'button[title="New collection"]', 0);
  const prompted = await waitFor(evaluate, `!!document.querySelector('[role="dialog"] input')`, 6000);
  check("the new collection prompt opens", Boolean(prompted), null);
  if (!prompted) {
    await shot("grpc-no-collection-prompt");
    return false;
  }
  await typeInto(send, evaluate, '[role="dialog"] input', COLLECTION);
  await clickButton(send, evaluate, "Create", { root: '[role="dialog"] button' });
  const listed = await waitFor(
    evaluate,
    `!!document.querySelector('button[aria-label="Actions for ${COLLECTION}"]')`,
    8000,
  );
  check("the collection shows in the tree", Boolean(listed), null);
  if (!listed) {
    await shot("grpc-collection-missing");
    return false;
  }

  if (!(await openMenu(ctx, `button[aria-label="Actions for ${COLLECTION}"]`))) {
    check("the collection menu opens", false, null);
    return false;
  }
  const protocols = `[...document.querySelectorAll('[role="menuitem"]')].some(
    (i) => (i.textContent || "").includes("gRPC"))`;
  await clickButton(send, evaluate, "New request", { exact: false, root: MENU_ITEMS });
  let submenu = await waitFor(evaluate, protocols, 2500);
  if (!submenu) {
    // Radix needs a second pointer pass on the submenu trigger, as the runner spec found too.
    await clickButton(send, evaluate, "New request", { exact: false, root: MENU_ITEMS });
    submenu = await waitFor(evaluate, protocols, 4000);
  }
  check("the request protocol submenu offers gRPC", Boolean(submenu), null);
  if (!submenu) {
    await shot("grpc-no-protocol-item");
    return false;
  }
  await clickButton(send, evaluate, "gRPC", { exact: false, root: MENU_ITEMS });
  const ready = await waitFor(evaluate, `!!document.querySelector(${JSON.stringify(URL_FIELD)})`, 12000);
  check("a gRPC request tab opens", Boolean(ready), null);
  if (!ready) {
    await shot("grpc-no-request-tab");
    return false;
  }
  await wait(250);

  const badge = await evaluate(
    `[...document.querySelectorAll("span")].some(s => s.textContent.trim() === "gRPC" && s.className.split(/\\s+/).includes("font-bold"))`,
  );
  check("the request bar shows a gRPC badge instead of an HTTP method", Boolean(badge), null);

  const onMessage = await evaluate(activeTabExpression("Message"));
  check("the request editor opens on its Message tab", onMessage === true, { onMessage });

  const typed = await typeIntoField(ctx, URL_FIELD, origin);
  check("the server origin reaches the URL field", flat(typed) === origin, { typed, origin });
  return flat(typed) === origin;
};

/** Leaves the workspace as it was found, because every spec shares one app instance. */
const teardown = async (ctx) => {
  const { clickAt, clickButton, evaluate, send, wait, waitFor } = ctx;

  if (await evaluate(`!!document.querySelector('[role="dialog"] button')`)) {
    await clickAt(send, evaluate, '[role="dialog"] button[aria-label="Close dialog"]', 0).catch(
      () => null,
    );
    await wait(250);
  }
  for (let guard = 0; guard < 6; guard += 1) {
    const open = await evaluate(
      `document.querySelectorAll('div[data-request-tab-id] button[aria-label^="Close "]').length`,
    );
    if (!open) {
      break;
    }
    await clickAt(send, evaluate, 'div[data-request-tab-id] button[aria-label^="Close "]', 0);
    await wait(350);
    if (await evaluate(`!!document.querySelector('[role="dialog"] button')`)) {
      await clickButton(send, evaluate, "Close tab", { root: '[role="dialog"] button' }).catch(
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
  if (await openMenu(ctx, `button[aria-label="Actions for ${COLLECTION}"]`)) {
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
    ctx.check("the QA collection is removed again", Boolean(gone), { asked: Boolean(asked) });
  }
};

export async function run(ctx) {
  const { check, clickAt, clickButton, dataDir, evaluate, pressKey, send, shot, waitFor, wait } =
    ctx;

  const peer = await startGrpcPeer({ streamGapMs: 220 });

  try {
    if (!(await openGrpcRequest(ctx, peer.url))) {
      return;
    }

    // ------------------------------------------------------------ the protos tab first
    await setEditorTab(ctx, "Protos");
    const protosVisible = await waitFor(
      evaluate,
      `document.body.innerText.includes("No protos yet")`,
      6000,
    );
    check("a gRPC request with no protos says so in the Protos tab", Boolean(protosVisible), null);

    const beforeProtos = (await snap(evaluate)).invoke;
    check(
      "Invoke is disabled and names the missing protos",
      beforeProtos?.disabled === true &&
        beforeProtos?.title === "Compile at least one .proto file in the Protos tab",
      beforeProtos,
    );

    await clickAt(send, evaluate, 'button[aria-label="Add empty proto"]', 0);
    const added = await waitFor(
      evaluate,
      `document.querySelector('input[aria-label="Proto file name"]')?.value === "service-1.proto" ? 1 : 0`,
      8000,
    );
    await wait(600);
    const seeded = collectionFile(dataDir)?.protoFiles?.[0]?.content ?? "";
    check(
      "adding an empty proto seeds a starter schema and saves it selected",
      Boolean(added) && String(seeded).includes("service Greeter"),
      { added: Boolean(added), seeded: flat(seeded).slice(0, 90) },
    );

    const named = await typeIntoField(ctx, 'input[aria-label="Proto file name"]', PROTO_FILE);
    check("the proto file can be renamed", flat(named) === PROTO_FILE, { named });
    const typedProto = await typeIntoField(ctx, '[aria-label="Proto source"]', PROTO);
    check(
      "the schema reaches the proto editor",
      flat(typedProto) === PROTO,
      { got: flat(typedProto).slice(0, 140) },
    );
    if (flat(typedProto) !== PROTO) {
      await shot("grpc-proto-typing");
      return;
    }
    const dirty = await waitFor(evaluate, `document.body.innerText.includes("unsaved")`, 4000);
    check("an edited proto stays unsaved until it is compiled", Boolean(dirty), null);

    await clickButton(send, evaluate, "Save & compile");
    const summary = await waitFor(
      evaluate,
      `document.body.innerText.includes("qa · 1 svc · 2 msg") ? 1 : 0`,
      30000,
    );
    const compiled = await snap(evaluate);
    check("saving compiles the proto and summarises it in the file list", Boolean(summary), {
      summary: Boolean(summary),
      invokeTitle: compiled.invoke?.title,
    });
    if (!summary) {
      await shot("grpc-compile-failed");
      return;
    }
    await shot("grpc-compiled");

    const stored = collectionFile(dataDir);
    check(
      "the proto is stored with the collection, not the request",
      stored?.protoFiles?.[0]?.name === PROTO_FILE &&
        String(stored.protoFiles[0].content).includes("service Echo") &&
        stored.protoFiles[0].sizeBytes > 0,
      { protoFiles: stored?.protoFiles?.length ?? null },
    );

    // ------------------------------------------------------ the service and method picker
    if (!(await openMenu(ctx, SERVICE_TRIGGER))) {
      check("the service picker opens", false, null);
      return;
    }
    const groups = await evaluate(
      `[...document.querySelectorAll('[role="menu"] [class*="uppercase"]')].map(i => (i.textContent || "").trim()).join(",")`,
    );
    check("services are grouped under their proto package", String(groups).toLowerCase().includes("qa"), {
      groups,
    });
    await pickMenu(ctx, "Echo");
    const serviceChosen = await waitFor(
      evaluate,
      `document.querySelector(${JSON.stringify(SERVICE_TRIGGER)})?.textContent.includes("Echo") ? 1 : 0`,
      6000,
    );
    check("picking a service fills the trigger", Boolean(serviceChosen), null);

    if (!(await openMenu(ctx, METHOD_TRIGGER))) {
      check("the method picker opens", false, null);
      return;
    }
    const methods = await evaluate(`(() => {
      return [...document.querySelectorAll('[role="menu"] [role="menuitemradio"]')].map((item) => ({
        text: (item.innerText || "").replace(/\\s+/g, " ").trim(),
        disabled: item.getAttribute("aria-disabled") === "true",
      }));
    })()`);
    check(
      "every method is listed with its streaming kind",
      methods?.length === 4 && methods.some((row) => row.text.includes("Server streaming")),
      { rows: methods?.map((row) => row.text) ?? null },
    );
    check(
      "a client-streaming method is listed but cannot be chosen",
      methods?.find((row) => row.text.includes("Push"))?.disabled === true &&
        methods.some((row) => row.text.includes("Client streaming")),
      { rows: methods?.map((row) => `${row.text}=${row.disabled}`) ?? null },
    );
    await pickMenu(ctx, "Unary");
    const unlocked = await waitFor(
      evaluate,
      `(() => { const b = document.querySelector(${JSON.stringify(INVOKE)}); return b && !b.disabled ? 1 : 0; })()`,
      6000,
    );
    const ready = await snap(evaluate);
    check(
      "a supported method unlocks Invoke while the request stays unsaved",
      Boolean(unlocked) &&
        ready.invoke?.disabled === false &&
        ready.toolbar?.disabled === false &&
        ready.invoke?.title === "Invoke the selected method" &&
        ready.toolbar?.title === "Invoke (Ctrl+Enter)",
      { invoke: ready.invoke, toolbar: ready.toolbar },
    );
    const controls = await evaluate(
      `document.querySelectorAll('button[aria-label^="Invoke gRPC"]').length`,
    );
    check(
      "the toolbar and the response pane each own exactly one invoke control",
      controls === 2,
      { controls },
    );
    const chip = await evaluate(
      `!!document.querySelector('[title="Request path /qa.Echo/Unary"]')`,
    );
    check("the chosen method shows its kind and wire path", Boolean(chip), null);

    const clamped = await typeIntoField(ctx, DEADLINE, "50");
    check("a short deadline survives the keystrokes that type it", flat(clamped) === "50", {
      kept: clamped,
    });
    await pressKey(send, "Tab", "Tab");
    const snapped = await fieldText(evaluate, DEADLINE);
    check("leaving the field snaps a short deadline up to the minimum", snapped === "100", {
      snapped,
    });
    await typeIntoField(ctx, DEADLINE, "30000");

    // ------------------------------------------------------------- metadata and one call
    await setEditorTab(ctx, "Metadata");
    await typeIntoField(ctx, '[aria-label="Metadata key 1"]', "x-nixman-qa");
    await typeIntoField(ctx, '[aria-label="Metadata value 1"]', "hello-meta");
    const counted = await waitFor(
      evaluate,
      `(() => [...document.querySelectorAll("button")].some(
        (b) => /^Metadata\\s*1$/.test((b.textContent || "").trim())) ? 1 : 0)()`,
      4000,
    );
    check("the metadata tab counts the filled row", Boolean(counted), null);

    const unarySeen = peer.calls.length;
    await invokeWith(ctx, '{"name":"qa-client","count":1}');
    const unaryStatus = await waitStatus(evaluate, "0 OK");
    const unary = await snap(evaluate);
    check(
      "a unary call renders its reply and ends with OK",
      unaryStatus === "0 OK" && unary.rows === 1 && unary.rowText.includes("hello qa-client"),
      { status: unary.status, rows: unary.rows, rowText: unary.rowText },
    );
    check(
      "the pane header reports the count, size and duration",
      /1 msg · .+ · \d+ ms/.test(unary.header ?? ""),
      { header: unary.header },
    );
    await shot("grpc-unary");

    const sawUnary = peer.calls[unarySeen] ?? null;
    check(
      "the call crossed the wire with its path, payload, metadata and deadline",
      sawUnary?.path === "/qa.Echo/Unary" &&
        sawUnary?.name === "qa-client" &&
        String(sawUnary?.contentType).startsWith("application/grpc") &&
        sawUnary?.metadata === "hello-meta" &&
        sawUnary?.timeout === "30000000u",
      { call: sawUnary },
    );

    const headers = await showSection(ctx, "headers");
    check(
      "response headers are listed apart from the body",
      String(headers.table).includes("x-qa-header unary-hello"),
      { table: headers.table },
    );
    const trailers = await showSection(ctx, "trailers");
    check(
      "trailers carry what the server sent after the status",
      String(trailers.table).includes("x-qa-trailer unary-end"),
      { table: trailers.table },
    );

    await showSection(ctx, "messages");
    await clickAt(send, evaluate, `${MESSAGES} [data-grpc-message-row]`, 0);
    const detail = await waitFor(
      evaluate,
      `!!document.querySelector('[aria-label="Selected gRPC message"]')`,
      4000,
    );
    const selected = (await snap(evaluate)).selected;
    check(
      "opening a message shows the decoded protobuf as pretty JSON",
      Boolean(detail) && String(selected).includes('"text": "hello qa-client"'),
      { selected: flat(selected).slice(0, 140) },
    );

    // ---------------------------------------------------------- streaming rendered live
    await pickMethod(ctx, "Stream");
    const streamSeen = peer.calls.length;
    await invokeWith(ctx, '{"name":"qa-client","count":6}');
    const inFlight = (await snap(evaluate)).cancel;
    check("a streaming call can be cancelled while it runs", inFlight === true, { inFlight });
    const rowsWhileOpen = await waitFor(
      evaluate,
      `(() => {
        const list = document.querySelector(${JSON.stringify(MESSAGES)});
        const rows = list ? list.querySelectorAll("[data-grpc-message-row]").length : 0;
        const status = document.querySelector("[data-grpc-status]")?.innerText ?? "";
        return rows >= 2 && status.includes("streaming") ? rows : 0;
      })()`,
      15000,
    );
    check(
      "messages render while the stream is still open",
      Boolean(rowsWhileOpen) && rowsWhileOpen < 6,
      { rowsWhileOpen: rowsWhileOpen ?? 0 },
    );
    await shot("grpc-streaming");
    const streamStatus = await waitStatus(evaluate, "0 OK");
    const streamed = await snap(evaluate);
    check(
      "the whole stream arrives in order and the pill settles",
      streamStatus === "0 OK" &&
        streamed.rows === 6 &&
        streamed.rowText.includes("tick 1 for qa-client") &&
        streamed.rowText.includes("tick 6 for qa-client"),
      { status: streamed.status, rows: streamed.rows, rowText: streamed.rowText.slice(0, 220) },
    );
    check(
      "the server saw the message count the body asked for",
      peer.calls[streamSeen]?.count === 6,
      { call: peer.calls[streamSeen] },
    );

    // ------------------------------------------------------------------ cancel mid-stream
    const cancelledSeen = peer.calls.length;
    await invokeWith(ctx, '{"name":"qa-client","count":40}');
    const partial = await waitFor(
      evaluate,
      `(() => {
        const list = document.querySelector(${JSON.stringify(MESSAGES)});
        const rows = list ? list.querySelectorAll("[data-grpc-message-row]").length : 0;
        return rows >= 2 ? rows : 0;
      })()`,
      15000,
    );
    check("messages accumulate on a long stream", Boolean(partial), { rows: partial ?? 0 });
    if (!partial) {
      await shot("grpc-cancel-no-rows");
      return;
    }
    await clickButton(send, evaluate, "Cancel");
    const cancelledBanner = await waitFor(
      evaluate,
      `(() => {
        const pane = document.querySelector(${JSON.stringify(PANE)});
        return pane && /CANCELLED/.test(pane.innerText) ? 1 : 0;
      })()`,
      15000,
    );
    const afterCancel = await snap(evaluate);
    check(
      "cancelling reports the cancellation and keeps the messages already received",
      Boolean(cancelledBanner) && afterCancel.rows >= 2 && afterCancel.cancel === false,
      { rowsAfterCancel: afterCancel.rows, pane: afterCancel.pane?.slice(0, 180) },
    );
    check(
      "the cancelled stream was really running on the server and stopped there",
      peer.calls[cancelledSeen]?.path === "/qa.Echo/Stream" &&
        peer.calls[cancelledSeen]?.count === 40 &&
        peer.calls[cancelledSeen]?.aborted === true &&
        peer.calls[cancelledSeen]?.sent < 40,
      { call: peer.calls[cancelledSeen] },
    );
    await shot("grpc-cancelled");

    // ------------------------------------------------- clearing throws away a live call too
    const clearedSeen = peer.calls.length;
    await clickAt(send, evaluate, 'button[aria-label="Clear gRPC response"]', 0);
    await invokeWith(ctx, '{"name":"qa-client","count":40}');
    const beforeClear = await waitFor(
      evaluate,
      `(() => {
        const list = document.querySelector(${JSON.stringify(MESSAGES)});
        const rows = list ? list.querySelectorAll("[data-grpc-message-row]").length : 0;
        return rows >= 2 ? rows : 0;
      })()`,
      15000,
    );
    check("the replacement stream starts delivering", Boolean(beforeClear), {
      rows: beforeClear ?? 0,
    });
    await clickAt(send, evaluate, 'button[aria-label="Clear gRPC response"]', 0);
    await wait(2500);
    const afterClear = await snap(evaluate);
    check(
      "clearing a running call empties the pane and keeps it empty",
      afterClear.rows === 0 && afterClear.status === "idle" && afterClear.cancel === false,
      { status: afterClear.status, rows: afterClear.rows, pane: afterClear.pane?.slice(0, 160) },
    );
    check(
      "clearing also stopped that call on the server",
      peer.calls[clearedSeen]?.path === "/qa.Echo/Stream" &&
        peer.calls[clearedSeen]?.aborted === true,
      { call: peer.calls[clearedSeen] },
    );
    await shot("grpc-cleared-midstream");

    // ------------------------------------------------------ a non-OK status is a result
    const failSeen = peer.calls.length;
    await pickMethod(ctx, "Fail");
    await invokeWith(ctx, '{"name":"qa-client","count":1}');
    const failStatus = await waitStatus(evaluate, "5 NOT_FOUND");
    const failed = await snap(evaluate);
    const failMessage = flat(
      await evaluate(`document.querySelector("[data-grpc-status-message]")?.innerText ?? null`),
    );
    check(
      "a non-OK gRPC status renders as a result, not a transport error",
      failStatus === "5 NOT_FOUND" &&
        failMessage === "widget missing" &&
        !String(failed.pane).includes("NETWORK"),
      { status: failed.status, message: failMessage, pane: failed.pane?.slice(0, 220) },
    );
    check(
      "the message sent before the error is kept",
      failed.rows === 1 && String(failed.rowText).includes("a reply before the error"),
      { rows: failed.rows, rowText: failed.rowText },
    );
    const failTrailers = await showSection(ctx, "trailers");
    check(
      "the failing call still ends with its trailers",
      String(failTrailers.table).includes("x-qa-trailer fail-end"),
      { table: failTrailers.table },
    );
    check(
      "the peer recorded the failed route",
      peer.calls[failSeen]?.path === "/qa.Echo/Fail",
      { call: peer.calls[failSeen] },
    );
    await shot("grpc-not-found");

    // --------------------------------------------------- an unreachable host is an error
    await pickMethod(ctx, "Unary");
    await showSection(ctx, "messages");
    const dead = await typeIntoField(ctx, URL_FIELD, "http://127.0.0.1:9");
    check("the URL can be pointed at a dead port", flat(dead) === "http://127.0.0.1:9", { dead });
    await setEditorTab(ctx, "Message");
    await clickAt(send, evaluate, INVOKE, 0);
    const networkError = await waitFor(
      evaluate,
      `(() => {
        const pane = document.querySelector(${JSON.stringify(PANE)});
        return pane && /NETWORK|TIMEOUT/.test(pane.innerText) ? 1 : 0;
      })()`,
      25000,
    );
    const deadSnap = await snap(evaluate);
    check(
      "a call that never reaches a server is an error instead of a status",
      Boolean(networkError) && !String(deadSnap.status).includes("OK"),
      { status: deadSnap.status, pane: deadSnap.pane?.slice(0, 180) },
    );
    const back = await typeIntoField(ctx, URL_FIELD, peer.url);
    check("the URL points back at the live peer", flat(back) === peer.url, { back });

    // --------------------------------------------------------------------- what is saved
    await clickAt(send, evaluate, 'button[aria-label="Save request"]', 0);
    const saved = await waitFor(evaluate, `document.body.innerText.includes("Request saved")`, 10000);
    check("the gRPC request saves into its collection", Boolean(saved), null);
    const savedFile = collectionFile(dataDir);
    const onDisk = JSON.stringify(savedFile ?? {});
    check(
      "the saved request keeps its service, method, message and metadata",
      onDisk.includes('"service":"qa.Echo"') &&
        onDisk.includes('"method":"Unary"') &&
        onDisk.includes("qa-client") &&
        onDisk.includes("x-nixman-qa"),
      {
        service: onDisk.includes('"service":"qa.Echo"'),
        method: onDisk.includes('"method":"Unary"'),
        metadata: onDisk.includes("x-nixman-qa"),
      },
    );
    check(
      "the saved request claims no streaming mode and no proto id list",
      // A file that could not be read holds neither key either, so the negatives have to require it.
      Boolean(savedFile) &&
        !onDisk.includes('"streaming"') &&
        !onDisk.includes("protoFileIds"),
      {
        read: Boolean(savedFile),
        streaming: onDisk.includes('"streaming"'),
        protoFileIds: onDisk.includes("protoFileIds"),
      },
    );

    // ------------------------------------------------------------------------ clearing up
    await showSection(ctx, "messages");
    await clickAt(send, evaluate, 'button[aria-label="Clear gRPC response"]', 0);
    const cleared = await waitFor(
      evaluate,
      `document.querySelector(${JSON.stringify(PANE)})?.innerText.includes("Invoke a unary or server-streaming method") ? 1 : 0`,
      6000,
    );
    check("clearing returns the response pane to its empty state", Boolean(cleared), null);

    // The peer must survive a full round trip after every call, including the cancelled one.
    const lastSeen = peer.calls.length;
    await setEditorTab(ctx, "Message");
    await clickAt(send, evaluate, INVOKE, 0);
    const finalStatus = await waitStatus(evaluate, "0 OK");
    check(
      "the pane still works after clear, cancel and an error",
      finalStatus === "0 OK" && peer.calls.length === lastSeen + 1,
      { status: finalStatus, calls: peer.calls.length },
    );
  } finally {
    await peer.close().catch(() => undefined);
    await teardown(ctx).catch(() => undefined);
  }
}
