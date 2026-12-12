export const name = "composite-fields";

/**
 * End-to-end coverage for the composite value editor: the `{}` affordance on
 * params/header rows, the fields modal (shape detection, no-op Apply, single
 * field rebuild, add row, text mode round trip, cancel) and the variable path
 * that writes the rebuilt value back into its own scope on disk.
 */

const snap = (evaluate) =>
  evaluate(`(() => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')];
    const top = dialogs[dialogs.length - 1] || null;
    const apply = top ? [...top.querySelectorAll('button')].find(b => b.textContent.trim() === 'Apply') : null;
    const paragraphs = top ? [...top.querySelectorAll('p')] : [];
    return {
      dialogs: dialogs.map(d => d.getAttribute('aria-label')),
      fields: top ? [...top.querySelectorAll('input[aria-label^="Field "]')].map(i => i.value) : [],
      shape: top ? (top.querySelector('[aria-label="Field shape"]')?.textContent || '').trim() : null,
      applyDisabled: apply ? apply.disabled : null,
      result: paragraphs.length ? paragraphs[paragraphs.length - 1].innerText : null,
      rawText: top ? top.querySelector('textarea[aria-label="Value as text"]')?.value ?? null : null,
      braces: document.querySelectorAll('button[aria-label="Edit value fields"]').length,
      breakButton: top ? [...top.querySelectorAll('button')].some(b => b.textContent.trim() === 'Break into fields…') : false,
      dialogInputs: top ? [...top.querySelectorAll('input')].map(i => i.value).filter(v => v !== '') : [],
      toast: document.body.innerText.match(/\\{\\{[^}]+\\}\\} updated|Variable saved|Could not save the variable/)?.[0] ?? null,
    };
  })()`);

const rowText = (evaluate, label) =>
  evaluate(
    `document.querySelector('[aria-label="${label}"]')?.querySelector('.cm-line')?.textContent ?? null`,
  );

export async function run(ctx) {
  const { evaluate, send, clickAt, clickButton, typeInto, waitFor, wait, check, shot } = ctx;

  // --------------------------------------------------------------- fresh request
  // The toolbar button opens a protocol menu, so the item has to be picked too.
  await clickAt(send, evaluate, 'button[aria-label="New request"]', 0);
  if (await waitFor(evaluate, `!!document.querySelector('[role="menuitem"]')`, 4000)) {
    await clickButton(send, evaluate, "HTTP request", {
      exact: false,
      root: '[role="menuitem"]',
    });
  }
  const ready = await waitFor(
    evaluate,
    `!!document.querySelector('[aria-label="Request URL"]')`,
    12000,
  );
  check("new request opens the editor", Boolean(ready), { url: await rowText(evaluate, "Request URL") });

  // --------------------------------------------------------- params: query shape
  await clickButton(send, evaluate, "Params", { exact: false });
  await waitFor(evaluate, `!!document.querySelector('[aria-label="Param key 1"]')`);
  await typeInto(send, evaluate, '[aria-label="Param key 1"]', "filter");
  await typeInto(send, evaluate, '[aria-label="Param value 1"]', "a=1&b=2");
  await wait(500);
  let s = await snap(evaluate);
  check("query value offers the fields editor", s.braces === 1, { braces: s.braces });

  await clickAt(send, evaluate, 'button[aria-label="Edit value fields"]', 0);
  await waitFor(evaluate, `document.querySelectorAll('[role="dialog"]').length > 0`);
  s = await snap(evaluate);
  check(
    "query shape and fields detected",
    s.shape === "Query string" && s.fields.join(",") === "a,b" && s.applyDisabled === true,
    { shape: s.shape, fields: s.fields, applyDisabled: s.applyDisabled },
  );
  check("untouched preview keeps the source verbatim", s.result === "a=1&b=2", { result: s.result });

  await typeInto(send, evaluate, '[role="dialog"] input[aria-label="Field 2"]', "page");
  s = await snap(evaluate);
  check(
    "renaming one key rebuilds the query only there",
    s.result === "a=1&page=2" && s.applyDisabled === false,
    { result: s.result },
  );
  await clickButton(send, evaluate, "Apply");
  await waitFor(evaluate, `!document.querySelector('[role="dialog"]')`);
  check(
    "apply writes the rebuilt query into the row",
    (await rowText(evaluate, "Param value 1")) === "a=1&page=2",
    { value: await rowText(evaluate, "Param value 1") },
  );
  await shot("params-applied");

  // -------------------------------------------------------- headers: cookie shape
  await clickButton(send, evaluate, "Headers", { exact: false });
  await waitFor(evaluate, `!!document.querySelector('[aria-label="Header key 1"]')`);
  await typeInto(send, evaluate, '[aria-label="Header key 1"]', "Cookie");
  await typeInto(send, evaluate, '[aria-label="Header value 1"]', "sid=abc; theme=dark; Secure");
  await wait(500);
  s = await snap(evaluate);
  check("cookie value offers the fields editor", s.braces === 1, { braces: s.braces });

  await clickAt(send, evaluate, 'button[aria-label="Edit value fields"]', 0);
  await waitFor(evaluate, `document.querySelectorAll('[role="dialog"]').length > 0`);
  s = await snap(evaluate);
  check(
    "cookie fields keep flags and values apart",
    s.fields.join(",") === "sid,theme,Secure" && s.applyDisabled === true,
    { fields: s.fields, dialogs: s.dialogs },
  );

  await clickButton(send, evaluate, "Add field", { root: '[role="dialog"] button' });
  await wait(400);
  s = await snap(evaluate);
  check(
    "an empty extra row does not dirty the value",
    s.fields.length === 4 && s.applyDisabled === true && s.result === "sid=abc; theme=dark; Secure",
    { fields: s.fields, applyDisabled: s.applyDisabled, result: s.result },
  );

  await typeInto(send, evaluate, '[role="dialog"] [aria-label="Value 2"]', "light");
  s = await snap(evaluate);
  check(
    "editing one value leaves other separators alone",
    s.result === "sid=abc; theme=light; Secure" && s.applyDisabled === false,
    { result: s.result },
  );
  await shot("cookie-modal");
  await clickButton(send, evaluate, "Apply");
  await waitFor(evaluate, `!document.querySelector('[role="dialog"]')`);
  check(
    "apply rebuilds the header in place",
    (await rowText(evaluate, "Header value 1")) === "sid=abc; theme=light; Secure",
    { value: await rowText(evaluate, "Header value 1") },
  );

  await clickAt(send, evaluate, 'button[aria-label="Edit value fields"]', 0);
  await waitFor(evaluate, `document.querySelectorAll('[role="dialog"]').length > 0`);
  await clickButton(send, evaluate, "Edit as text", { root: '[role="dialog"] button' });
  await wait(400);
  s = await snap(evaluate);
  check("text mode carries the current value", s.rawText === "sid=abc; theme=light; Secure", {
    rawText: s.rawText,
  });
  await clickButton(send, evaluate, "Edit as fields", { root: '[role="dialog"] button' });
  await wait(400);
  s = await snap(evaluate);
  check(
    "fields mode re-parses the text",
    s.fields.join(",") === "sid,theme,Secure",
    { fields: s.fields },
  );
  await clickButton(send, evaluate, "Cancel", { root: '[role="dialog"] button' });
  await waitFor(evaluate, `!document.querySelector('[role="dialog"]')`);
  check(
    "cancel leaves the header untouched",
    (await rowText(evaluate, "Header value 1")) === "sid=abc; theme=light; Secure",
    { value: await rowText(evaluate, "Header value 1") },
  );

  // ------------------------------------------------------- variable token round trip
  const addRow = await evaluate(
    `[...document.querySelectorAll('button')].findIndex(b => (b.textContent || '').trim() === 'Add row')`,
  );
  await clickAt(send, evaluate, "button", addRow);
  await wait(500);
  await typeInto(send, evaluate, '[aria-label="Header key 2"]', "Cookie");
  await typeInto(send, evaluate, '[aria-label="Header value 2"]', "{{cookie}}");
  await wait(600);
  s = await snap(evaluate);
  check(
    "an unresolved token shows no fields editor",
    s.braces === 1 && (await rowText(evaluate, "Header value 2")) === "{{cookie}}",
    { braces: s.braces },
  );

  await clickAt(send, evaluate, ".cm-var-token", 0);
  const created = await waitFor(
    evaluate,
    `[...document.querySelectorAll('[role="dialog"]')].some(d => (d.getAttribute('aria-label') || '').includes('cookie'))`,
  );
  s = await snap(evaluate);
  check("clicking the token opens the variable dialog", Boolean(created), { dialogs: s.dialogs });

  await typeInto(send, evaluate, '[role="dialog"] input[placeholder="https://api.example.com"]', "sid=abc; theme=dark; Secure");
  s = await snap(evaluate);
  check("the variable dialog offers Break into fields", s.breakButton, { breakButton: s.breakButton });

  await clickButton(send, evaluate, "Break into fields…");
  const nested = await waitFor(evaluate, `document.querySelectorAll('[role="dialog"]').length >= 2`);
  s = await snap(evaluate);
  check(
    "fields modal stacks above the variable dialog",
    Boolean(nested) && s.fields.join(",") === "sid,theme,Secure",
    { dialogs: s.dialogs, fields: s.fields },
  );
  await typeInto(send, evaluate, '[role="dialog"] [aria-label="Value 2"]', "light");
  s = await snap(evaluate);
  check("nested preview rebuilds one field", s.result === "sid=abc; theme=light; Secure", {
    result: s.result,
  });
  await shot("variable-nested");
  await clickButton(send, evaluate, "Apply");
  await waitFor(evaluate, `document.querySelectorAll('[role="dialog"]').length === 1`);
  s = await snap(evaluate);
  check(
    "apply fills the variable dialog value",
    s.dialogInputs.includes("sid=abc; theme=light; Secure"),
    { dialogInputs: s.dialogInputs },
  );

  await clickButton(send, evaluate, "Save", { root: '[role="dialog"] button' });
  const saved = await waitFor(evaluate, `!document.querySelector('[role="dialog"]')`);
  await wait(700);
  s = await snap(evaluate);
  check("variable saved and dialog closed", Boolean(saved) && s.toast === "Variable saved", {
    toast: s.toast,
  });

  await wait(1200);
  s = await snap(evaluate);
  check(
    "resolved token gains the fields editor and keeps its text",
    s.braces === 2 && (await rowText(evaluate, "Header value 2")) === "{{cookie}}",
    { braces: s.braces },
  );

  await clickAt(send, evaluate, 'button[aria-label="Edit value fields"]', 1);
  await waitFor(
    evaluate,
    `[...document.querySelectorAll('[role="dialog"]')].some(d => (d.getAttribute('aria-label') || '').includes('{{cookie}}'))`,
  );
  s = await snap(evaluate);
  check(
    "modal seeds from the stored variable, not the row text",
    s.fields.join(",") === "sid,theme,Secure" && s.result === "sid=abc; theme=light; Secure",
    { dialogs: s.dialogs, result: s.result },
  );
  await typeInto(send, evaluate, '[role="dialog"] [aria-label="Value 1"]', "xyz");
  s = await snap(evaluate);
  check("variable preview updates independently", s.result === "sid=xyz; theme=light; Secure", {
    result: s.result,
  });
  await clickButton(send, evaluate, "Apply");
  await waitFor(evaluate, `!document.querySelector('[role="dialog"]')`);
  await wait(900);
  s = await snap(evaluate);
  check(
    "apply writes the variable and leaves the token in the row",
    s.toast === "{{cookie}} updated" && (await rowText(evaluate, "Header value 2")) === "{{cookie}}",
    { toast: s.toast },
  );
  await shot("variable-applied");

  const onDisk = ctx.readDataFile("library/globals.json");
  check(
    "rebuilt value persisted to the variable scope on disk",
    typeof onDisk === "string" && onDisk.includes("sid=xyz; theme=light; Secure"),
    { globals: onDisk?.match(/sid=[^"]*/)?.[0] ?? null },
  );

  // ------------------------------------------------------------- authorization row
  const secondAdd = await evaluate(
    `[...document.querySelectorAll('button')].findIndex(b => (b.textContent || '').trim() === 'Add row')`,
  );
  await clickAt(send, evaluate, "button", secondAdd);
  await wait(500);
  await typeInto(send, evaluate, '[aria-label="Header key 3"]', "Authorization");
  await typeInto(send, evaluate, '[aria-label="Header value 3"]', "Bearer eyJhbGci.abc");
  await wait(600);
  s = await snap(evaluate);
  check("authorization row adds its own editor", s.braces === 3, { braces: s.braces });
  await clickAt(send, evaluate, 'button[aria-label="Edit value fields"]', 2);
  await waitFor(evaluate, `document.querySelectorAll('[role="dialog"]').length > 0`);
  s = await snap(evaluate);
  check(
    "authorization shape detected",
    s.shape === "Authorization" && s.fields.join(",") === "Bearer" && s.result === "Bearer eyJhbGci.abc",
    { shape: s.shape, fields: s.fields, result: s.result },
  );
  await shot("authorization-modal");
  await clickButton(send, evaluate, "Cancel", { root: '[role="dialog"] button' });
  await waitFor(evaluate, `!document.querySelector('[role="dialog"]')`);
  check(
    "cancel leaves the authorization row untouched",
    (await rowText(evaluate, "Header value 3")) === "Bearer eyJhbGci.abc",
    { value: await rowText(evaluate, "Header value 3") },
  );
}
