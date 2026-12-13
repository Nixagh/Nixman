import { createServer } from "node:http";

export const name = "sse-stream";

/**
 * Covers streaming responses end to end on a real build: frames must render while the
 * response is still open (not only after it completes), the SSE framing rules must hold
 * against a byte-exact payload, and the finished body must stay readable in Raw.
 * The loopback server is started here so timing and content are fully controlled.
 */

const FRAMES = [
  ": keep-alive\n\n",
  'event: measurement\nid: 1\nretry: 3000\ndata: {"seq":1,"progress":50}\n\n',
  "data: hello\n\n",
  "data: line one\ndata: line two\n\n",
  ": ping\n\n",
  "event: batch\nid: 7\ndata: [1,2]\n\n",
  "event: done\nid: last\ndata: [DONE]\n\n",
];
const DATA_FRAMES = FRAMES.filter((block) => /^data: /m.test(block)).length;

const NDJSON = ['{"seq":1,"ok":true}\n', "not json yet\n", '{"seq":3,"note":"last"}\n'];

const LIST = '[role="log"][aria-label="Stream frames"]';

const listSnap = (evaluate) =>
  evaluate(`(() => {
    const list = document.querySelector(${JSON.stringify(LIST)});
    if (!list) {
      return null;
    }
    const box = list.getBoundingClientRect();
    return {
      rows: list.querySelectorAll("li").length,
      text: list.innerText,
      height: Math.round(box.height),
      header: list.previousElementSibling
        ? list.previousElementSibling.innerText.replace(/\\s+/g, " ")
        : null,
      streaming: document.body.innerText.includes("streaming"),
    };
  })()`);

const URL_FIELD = '[aria-label="Request URL"]';

const openRequest = async ({ clickAt, clickButton, evaluate, send, waitFor, wait }) => {
  await clickAt(send, evaluate, 'button[aria-label="New request"]', 0);
  if (await waitFor(evaluate, `!!document.querySelector('[role="menuitem"]')`, 4000)) {
    await clickButton(send, evaluate, "HTTP request", {
      exact: false,
      root: '[role="menuitem"]',
    });
  }
  if (!(await waitFor(evaluate, `!!document.querySelector(${JSON.stringify(URL_FIELD)})`, 12000))) {
    return false;
  }
  // Give the freshly mounted editor one frame before aiming at it.
  await wait(200);
  return true;
};

// A DOM node cannot cross CDP by value, so the editor text is read back as a string.
const urlText = (evaluate) =>
  evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(URL_FIELD)});
    return field ? field.textContent.trim() : null;
  })()`);

const sendUrl = async ({ check, clickButton, evaluate, send, typeInto, waitFor, wait }, url) => {
  if (!(await waitFor(evaluate, `!!document.querySelector(${JSON.stringify(URL_FIELD)})`, 12000))) {
    check("a request tab with a URL field is available", false, { url });
    return false;
  }
  // A still-attaching CodeMirror surface can swallow the first focus attempt, so
  // confirm the text landed before clicking Send.
  let text = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await typeInto(send, evaluate, URL_FIELD, url);
    text = await urlText(evaluate);
    if (text === url) {
      break;
    }
    await wait(250);
  }
  check("the stream URL reaches the URL field", text === url, { typed: text, wanted: url });
  if (text !== url) {
    return false;
  }
  await clickButton(send, evaluate, "Send");
  return true;
};

export async function run(ctx) {
  const { check, clickAt, clickButton, evaluate, send, shot, typeInto, waitFor, wait } = ctx;

  const server = createServer(async (req, res) => {
    if (req.url === "/sse") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      for (const block of FRAMES) {
        res.write(block);
        await wait(220);
      }
      res.end();
      return;
    }
    if (req.url === "/ndjson") {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      for (const line of NDJSON) {
        res.write(line);
        await wait(180);
      }
      res.end();
      return;
    }
    if (req.url === "/slow") {
      // Long enough that the run can cancel mid-stream without racing the body to finish.
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.on("error", () => {});
      for (let seq = 1; seq <= 40 && !res.destroyed; seq += 1) {
        res.write(`event: tick\nid: ${seq}\ndata: {"seq":${seq}}\n\n`);
        await wait(250);
      }
      res.end();
      return;
    }
    res.writeHead(404).end("no route");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const api = { check, clickAt, clickButton, evaluate, send, shot, typeInto, waitFor, wait };

  try {
    if (!(await openRequest(api)) || !(await sendUrl(api, `${origin}/sse`))) {
      await shot("sse-no-url-field");
      return;
    }

    // ------------------------------------------- frames must arrive before completion
    const live = await waitFor(
      evaluate,
      `(() => {
        const list = document.querySelector(${JSON.stringify(LIST)});
        const rows = list ? list.querySelectorAll("li").length : 0;
        return rows >= 2 && document.body.innerText.includes("streaming") ? rows : 0;
      })()`,
      8000,
    );
    check("frames render while the response is still open", Boolean(live), {
      rowsWhileOpen: live ?? 0,
      total: DATA_FRAMES,
    });
    const during = await listSnap(evaluate);
    check(
      "the live list is shorter than the finished stream",
      Boolean(during && during.rows < DATA_FRAMES && during.streaming),
      { rows: during?.rows ?? null, streaming: during?.streaming ?? null },
    );
    await shot("sse-live");

    const closed = await waitFor(
      evaluate,
      `(() => {
        const text = document.body.innerText;
        return !text.includes("streaming") && text.includes("[DONE]") ? 1 : 0;
      })()`,
      15000,
    );
    check("the pane keeps the events view after the stream ends", Boolean(closed), null);

    const done = await listSnap(evaluate);
    check(
      "every data frame is listed and keep-alive comments are not",
      Boolean(done && done.rows === DATA_FRAMES),
      { rows: done?.rows ?? null, expected: DATA_FRAMES },
    );
    check(
      "event name, id and retry metadata are shown",
      Boolean(
        done &&
          done.text.includes("measurement") &&
          done.text.includes("id 1") &&
          done.text.includes("retry 3000ms"),
      ),
      { text: done?.text?.slice(0, 160) ?? null },
    );
    check(
      "a multi-line data frame stays one frame",
      Boolean(done && done.text.includes("line one") && done.text.includes("line two")),
      null,
    );
    check(
      "a JSON payload is pretty printed",
      Boolean(done && done.text.includes('"progress": 50')),
      { text: done?.text?.slice(-160) ?? null },
    );
    check(
      "nothing is left marked in flight once the body completed",
      Boolean(done && !done.text.includes("in flight")),
      { text: done?.text?.match(/in flight[^\n]*/)?.[0] ?? null },
    );
    check(
      "the header reports the stream kind and frame count",
      Boolean(done && done.header?.includes("Server-Sent Events") && done.header?.includes(`${DATA_FRAMES} frames`)),
      { header: done?.header ?? null },
    );
    await shot("sse-complete");

    // ------------------------------------------------------- the raw body stays intact
    await clickButton(send, evaluate, "raw");
    const rawVisible = await waitFor(
      evaluate,
      `document.body.innerText.includes(": keep-alive")`,
      8000,
    );
    check("raw view still shows the untouched stream", Boolean(rawVisible), null);

    await clickButton(send, evaluate, "events");
    const back = await waitFor(
      evaluate,
      `document.querySelector(${JSON.stringify(LIST)})?.querySelectorAll("li").length`,
      8000,
    );
    check("switching back to events rebuilds the same list", back === DATA_FRAMES, {
      rows: back ?? null,
    });

    // ------------------------------------------------------------------------ NDJSON
    if (!(await openRequest(api)) || !(await sendUrl(api, `${origin}/ndjson`))) {
      await shot("ndjson-no-url-field");
      return;
    }
    const ndDone = await waitFor(
      evaluate,
      `(() => {
        const list = document.querySelector(${JSON.stringify(LIST)});
        return list && list.querySelectorAll("li").length === ${NDJSON.length} ? 1 : 0;
      })()`,
      15000,
    );
    check("ndjson body lists one row per line", Boolean(ndDone), null);
    const nd = await listSnap(evaluate);
    check(
      "ndjson rows are labelled by payload type and non-JSON lines survive",
      Boolean(
        nd &&
          nd.header?.includes("NDJSON") &&
          nd.header?.includes(`${NDJSON.length} lines`) &&
          nd.text.includes("not json yet") &&
          nd.text.includes('"ok": true'),
      ),
      { header: nd?.header ?? null, text: nd?.text?.slice(0, 140) ?? null },
    );
    await shot("ndjson-complete");

    // ------------------------------------------------- cancelling keeps received frames
    if (!(await openRequest(api)) || !(await sendUrl(api, `${origin}/slow`))) {
      await shot("slow-no-url-field");
      return;
    }
    const partial = await waitFor(
      evaluate,
      `(() => {
        const list = document.querySelector(${JSON.stringify(LIST)});
        const rows = list ? list.querySelectorAll("li").length : 0;
        return rows >= 2 ? rows : 0;
      })()`,
      10000,
    );
    check("frames accumulate on a long stream", Boolean(partial), { rows: partial ?? 0 });
    if (!partial) {
      await shot("sse-no-partial-frames");
      return;
    }
    await clickButton(send, evaluate, "Cancel");
    const held = await waitFor(
      evaluate,
      `(() => {
        if (!document.body.innerText.includes("CANCELLED")) {
          return 0;
        }
        const list = document.querySelector(${JSON.stringify(LIST)});
        return list ? list.querySelectorAll("li").length : -1;
      })()`,
      12000,
    );
    check("cancelling keeps the frames already received", held >= 2, { rowsAfterCancel: held });
    await shot("sse-cancelled");
  } finally {
    server.close();
  }
}
