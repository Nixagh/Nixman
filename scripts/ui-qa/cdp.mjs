import { mkdirSync, writeFileSync } from "node:fs";

/**
 * Minimal Chrome DevTools Protocol driver for the WebView2 instance that Nixman
 * starts with `--remote-debugging-port`. Only the pieces the UI specs need are
 * implemented: DOM evaluation, real pointer/key input and screenshots.
 */

const SHIFT_CHARS = /[A-Z?!@#$%^&*()_+{}|:"<>~]/;

const KEY_CODES = {
  " ": "Space",
  "!": "Digit1",
  "@": "Digit2",
  "#": "Digit3",
  $: "Digit4",
  "%": "Digit5",
  "^": "Digit6",
  "&": "Digit7",
  "*": "Digit8",
  "(": "Digit9",
  ")": "Digit0",
  "-": "Minus",
  _: "Minus",
  "=": "Equal",
  "+": "Equal",
  "[": "BracketLeft",
  "{": "BracketLeft",
  "]": "BracketRight",
  "}": "BracketRight",
  "\\": "Backslash",
  "|": "Backslash",
  ";": "Semicolon",
  ":": "Semicolon",
  "'": "Quote",
  '"': "Quote",
  ",": "Comma",
  "<": "Comma",
  ".": "Period",
  ">": "Period",
  "/": "Slash",
  "?": "Slash",
  "`": "Backquote",
  "~": "Backquote",
};

const VIRTUAL_KEYS = {
  Space: 32,
  Enter: 13,
  Escape: 27,
  Delete: 46,
  Tab: 9,
  Digit0: 48,
  Digit1: 49,
  Digit2: 50,
  Digit3: 51,
  Digit4: 52,
  Digit5: 53,
  Digit6: 54,
  Digit7: 55,
  Digit8: 56,
  Digit9: 57,
  Semicolon: 186,
  Equal: 187,
  Comma: 188,
  Minus: 189,
  Period: 190,
  Slash: 191,
  Backquote: 192,
  BracketLeft: 219,
  Backslash: 220,
  BracketRight: 221,
  Quote: 222,
};

const MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function connect(port, { timeoutMs = 20000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let page = null;
  while (!page) {
    if (Date.now() > deadline) {
      throw new Error(`no Nixman page on http://127.0.0.1:${port} after ${timeoutMs}ms`);
    }
    const list = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((response) => response.json())
      .catch(() => []);
    page = list.find((target) => target.type === "page" && /tauri\.localhost/i.test(target.url));
    if (!page) {
      await wait(500);
    }
  }

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("websocket connect failed"));
  });

  let nextId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        reject(new Error(JSON.stringify(message.error)));
      } else {
        resolve(message.result);
      }
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send("Runtime.enable");
  await send("Page.enable");

  const evaluate = async (expression) => {
    const out = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (out.exceptionDetails) {
      throw new Error(`page error: ${JSON.stringify(out.exceptionDetails).slice(0, 400)}`);
    }
    return out.result?.value;
  };

  return {
    send,
    evaluate,
    close: () => socket.close(),
    title: page.title,
    url: page.url,
  };
}

export async function boxOf(evaluate, selector, index = 0) {
  return evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})][${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: r.left + r.width / 2,
      y: r.top + r.height / 2,
      w: r.width,
      h: r.height,
      text: (el.innerText || el.value || el.getAttribute("aria-label") || "").slice(0, 80),
      visible: r.width > 0 && r.height > 0 && el.offsetParent !== null,
    };
  })()`);
}

/** Real pointer click at the centre of an element, so hover/focus CSS applies. */
export async function clickAt(send, evaluate, selector, index = 0) {
  const box = await boxOf(evaluate, selector, index);
  if (!box) {
    throw new Error(`no element for ${selector}[${index}]`);
  }
  if (!box.visible) {
    throw new Error(`element not visible: ${selector}[${index}] ${JSON.stringify(box)}`);
  }
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: box.x,
    y: box.y,
    button: "left",
    clickCount: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: box.x,
    y: box.y,
    button: "left",
    clickCount: 1,
  });
  return box;
}

export async function clickButton(send, evaluate, text, { exact = true, root = "button" } = {}) {
  const matcher = exact
    ? `(b.textContent || '').trim() === ${JSON.stringify(text)}`
    : `(b.textContent || '').trim().startsWith(${JSON.stringify(text)})`;
  const index = await evaluate(
    `[...document.querySelectorAll(${JSON.stringify(root)})].findIndex(b => ${matcher})`,
  );
  if (index < 0) {
    throw new Error(`no ${root} matching ${text}`);
  }
  return clickAt(send, evaluate, root, index);
}

/**
 * Selects everything in the focused editor and types `text`, which is how a
 * person replaces a value. Blink only inserts a character when the `char`
 * event follows `rawKeyDown`, so all three are sent per character.
 */
export async function typeText(send, text) {
  for (const ch of text) {
    const code = /^[A-Za-z]$/.test(ch)
      ? `Key${ch.toUpperCase()}`
      : (KEY_CODES[ch] ?? "Unknown");
    const keyCode = VIRTUAL_KEYS[code] ?? ch.toUpperCase().charCodeAt(0);
    const modifiers = SHIFT_CHARS.test(ch) ? MODIFIERS.shift : 0;
    const base = {
      key: ch,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers,
    };
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await send("Input.dispatchKeyEvent", { type: "char", key: ch, code, modifiers, text: ch });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }
}

export async function pressKey(send, key, code, modifiers = 0) {
  const keyCode = VIRTUAL_KEYS[code] ?? key.toUpperCase().charCodeAt(0);
  const base = {
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    modifiers,
  };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

export async function typeInto(send, evaluate, selector, text, index = 0) {
  await clickAt(send, evaluate, selector, index);
  await wait(180);
  await pressKey(send, "a", "KeyA", MODIFIERS.ctrl);
  await wait(150);
  await typeText(send, text);
  await wait(380);
}

export async function waitFor(evaluate, expression, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await evaluate(expression);
    if (value) {
      return value;
    }
    if (Date.now() > deadline) {
      return null;
    }
    await wait(200);
  }
}

export async function screenshot(send, directory, name) {
  mkdirSync(directory, { recursive: true });
  const out = await send("Page.captureScreenshot", { format: "png" });
  const file = `${directory}/${name}.png`;
  writeFileSync(file, Buffer.from(out.data, "base64"));
  return file;
}

export { MODIFIERS };
