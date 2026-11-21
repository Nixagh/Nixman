(function () {
  const input = __nix_input;

  function stringifyConsole(value) {
    if (typeof value === "string") return value;
    try {
      const text = JSON.stringify(value);
      return text === undefined ? String(value) : text;
    } catch (error) {
      return String(value);
    }
  }

  function log(level, args) {
    const text = Array.prototype.slice.call(args).map(stringifyConsole).join(" ");
    __nix_log(level, text);
  }

  globalThis.console = {
    log: function () { log("log", arguments); },
    info: function () { log("info", arguments); },
    warn: function () { log("warn", arguments); },
    error: function () { log("error", arguments); },
    debug: function () { log("debug", arguments); },
  };

  function deepEqual(left, right) {
    if (left === right) return true;
    if (typeof left !== typeof right) return false;
    if (left === null || right === null) return false;
    if (typeof left !== "object") return false;
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch (error) {
      return false;
    }
  }

  function typeName(value) {
    if (value === null) return "null";
    if (Array.isArray(value)) return "array";
    return typeof value;
  }

  function format(value) {
    try {
      const text = JSON.stringify(value);
      return text === undefined ? String(value) : text;
    } catch (error) {
      return String(value);
    }
  }

  class Assertion {
    constructor(value, options) {
      const opts = options || {};
      this.value = value;
      this.negate = Boolean(opts.negate);
      this.__deep = Boolean(opts.deep);
    }

    get not() {
      return new Assertion(this.value, { negate: !this.negate, deep: this.__deep });
    }

    get to() { return this; }
    get be() { return this; }
    get have() { return this; }
    get deep() {
      return new Assertion(this.value, { negate: this.negate, deep: true });
    }

    assert(condition, message) {
      const pass = this.negate ? !condition : condition;
      if (!pass) {
        throw new Error((this.negate ? "Not: " : "") + message);
      }
      return this;
    }

    equal(expected) {
      const condition = this.__deep ? deepEqual(this.value, expected) : this.value === expected;
      return this.assert(condition, "expected " + format(this.value) + " to equal " + format(expected));
    }

    eql(expected) {
      return this.assert(deepEqual(this.value, expected), "expected " + format(this.value) + " to deeply equal " + format(expected));
    }

    a(expected) {
      return this.assert(typeName(this.value) === String(expected), "expected " + format(this.value) + " to be a " + expected);
    }

    above(expected) {
      return this.assert(this.value > expected, "expected " + format(this.value) + " to be above " + expected);
    }

    below(expected) {
      return this.assert(this.value < expected, "expected " + format(this.value) + " to be below " + expected);
    }

    least(expected) {
      return this.assert(this.value >= expected, "expected " + format(this.value) + " to be at least " + expected);
    }

    most(expected) {
      return this.assert(this.value <= expected, "expected " + format(this.value) + " to be at most " + expected);
    }

    within(range) {
      const min = range[0];
      const max = range[1];
      return this.assert(this.value >= min && this.value <= max, "expected " + format(this.value) + " to be within [" + min + ", " + max + "]");
    }

    include(expected) {
      const condition = Array.isArray(this.value)
        ? this.value.some(function (item) { return deepEqual(item, expected); })
        : typeof this.value === "string"
          ? this.value.indexOf(String(expected)) >= 0
          : false;
      return this.assert(condition, "expected " + format(this.value) + " to include " + format(expected));
    }

    length(expected) {
      const actual = this.value == null ? undefined : this.value.length;
      return this.assert(actual === expected, "expected length " + format(actual) + " to equal " + expected);
    }

    match(expected) {
      const pattern = expected instanceof RegExp ? expected : new RegExp(expected);
      return this.assert(pattern.test(String(this.value)), "expected " + format(this.value) + " to match " + pattern);
    }

    oneOf(values) {
      return this.assert(values.some((item) => deepEqual(item, this.value)), "expected " + format(this.value) + " to be one of " + format(values));
    }

    property(name, expected, hasExpected) {
      const exists = this.value != null && Object.prototype.hasOwnProperty.call(this.value, name);
      if (arguments.length < 2) {
        return this.assert(exists, "expected " + format(this.value) + " to have property " + name);
      }
      return this.assert(exists && deepEqual(this.value[name], expected), "expected property " + name + " to equal " + format(expected));
    }

    keys(expected) {
      const keys = this.value && typeof this.value === "object" ? Object.keys(this.value) : [];
      const condition = expected.every((key) => keys.indexOf(key) >= 0);
      return this.assert(condition, "expected keys " + format(keys) + " to contain " + format(expected));
    }

    status(expected) {
      const code = this.value && typeof this.value === "object" ? this.value.code : this.value;
      return this.assert(code === expected, "expected response status " + format(code) + " to equal " + expected);
    }
  }

  function defineFlag(name, check, expectation) {
    Object.defineProperty(Assertion.prototype, name, {
      configurable: true,
      get: function () {
        return this.assert(check(this.value), "expected " + format(this.value) + " to be " + expectation);
      },
    });
  }
  defineFlag("true", function (value) { return value === true; }, "true");
  defineFlag("false", function (value) { return value === false; }, "false");
  defineFlag("null", function (value) { return value === null; }, "null");
  defineFlag("undefined", function (value) { return value === undefined; }, "undefined");
  defineFlag("ok", function (value) { return Boolean(value); }, "truthy");

  function expect(value) {
    return new Assertion(value);
  }

  function Scope(values) {
    const data = Object.assign(Object.create(null), values || {});
    return {
      get(key) {
        const name = String(key);
        return Object.prototype.hasOwnProperty.call(data, name) ? data[name] : undefined;
      },
      set(key, value) {
        const name = String(key);
        const serialized = typeof value === "string"
          ? value
          : value === undefined
            ? ""
            : JSON.stringify(value);
        data[name] = serialized === undefined ? "" : serialized;
      },
      unset(key) {
        delete data[String(key)];
      },
      clear() {
        Object.keys(data).forEach((key) => { delete data[key]; });
      },
      has(key) {
        return Object.prototype.hasOwnProperty.call(data, String(key));
      },
      toObject() {
        return Object.assign({}, data);
      },
      replaceIn(template) {
        return String(template).replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (match, key) {
          const name = String(key).trim();
          return Object.prototype.hasOwnProperty.call(data, name) ? data[name] : match;
        });
      },
      __data: data,
    };
  }

  class HeaderList {
    constructor(headers) {
      this.__items = (headers || []).map(function (header) {
        return { key: String(header.key == null ? "" : header.key), value: String(header.value == null ? "" : header.value) };
      });
    }

    __find(name) {
      const wanted = String(name).toLowerCase();
      return this.__items.find(function (header) { return header.key.toLowerCase() === wanted; });
    }

    get(name) {
      const header = this.__find(name);
      return header ? header.value : undefined;
    }

    has(name) {
      return Boolean(this.__find(name));
    }

    add(entry) {
      if (!entry || entry.key == null) return;
      this.__items.push({ key: String(entry.key), value: String(entry.value == null ? "" : entry.value) });
    }

    upsert(entry) {
      if (!entry || entry.key == null) return;
      const header = this.__find(entry.key);
      if (header) {
        header.value = String(entry.value == null ? "" : entry.value);
      } else {
        this.add(entry);
      }
    }

    remove(name) {
      const wanted = String(name).toLowerCase();
      this.__items = this.__items.filter(function (header) { return header.key.toLowerCase() !== wanted; });
    }

    toObject() {
      const output = {};
      this.__items.forEach(function (header) { output[header.key] = header.value; });
      return output;
    }
  }

  const environment = Scope(input.scopes.environment);
  const collectionVariables = Scope(input.scopes.collection);
  const globals = Scope(input.scopes.globals);
  const variables = Scope(input.scopes.runtime);

  const requestHeaders = new HeaderList(input.request.headers);
  const request = {
    method: input.request.method || "GET",
    url: input.request.url || "",
    headers: requestHeaders,
    body: input.request.body == null ? undefined : input.request.body,
    auth: { type: input.request.authType || "none" },
  };

  let response;
  if (input.response) {
    const responseData = input.response;
    const responseHeaders = new HeaderList(responseData.headers);
    response = {
      code: responseData.code,
      status: responseData.status,
      responseTime: responseData.responseTimeMs,
      responseSize: responseData.responseSize,
      headers: responseHeaders,
      cookies: responseData.cookies || [],
      text() {
        if (responseData.bodyTruncated || responseData.body == null) {
          throw new Error("Response body is unavailable or exceeds the 10MB script limit");
        }
        return responseData.body;
      },
      json() {
        return JSON.parse(response.text());
      },
    };
  }

  function sendRequest(requestValue, callback) {
    if (typeof callback !== "function") {
      throw new Error("pm.sendRequest requires a callback");
    }
    let normalized;
    if (typeof requestValue === "string") {
      normalized = { url: requestValue, method: "GET", headers: [], body: null };
    } else {
      const value = requestValue || {};
      const headers = value.header || value.headers || [];
      normalized = {
        url: String(value.url || ""),
        method: String(value.method || "GET"),
        headers: (Array.isArray(headers) ? headers : [headers]).map(function (header) {
          return { key: String(header.key == null ? "" : header.key), value: String(header.value == null ? "" : header.value) };
        }),
        body: value.body == null ? null : typeof value.body === "string" ? value.body : JSON.stringify(value.body),
      };
    }
    let raw;
    try {
      raw = __nix_send_request(JSON.stringify(normalized));
    } catch (error) {
      callback(error, null);
      return;
    }
    const data = JSON.parse(raw);
    const responseHeaders = new HeaderList(data.headers);
    callback(null, {
      code: data.code,
      status: data.status,
      responseTime: data.responseTimeMs,
      responseSize: data.responseSize,
      headers: responseHeaders,
      text() { return data.body; },
      json() { return JSON.parse(data.body); },
    });
  }

  let testIndex = 0;
  function test(name, callback) {
    if (typeof callback !== "function") {
      throw new Error("pm.test expects a callback function");
    }
    const started = Date.now();
    try {
      const result = callback();
      if (result && typeof result.then === "function") {
        throw new Error("Async pm.test callbacks are not supported");
      }
      __nix_record_test(String(name), true, "", Date.now() - started, testIndex++);
    } catch (error) {
      __nix_record_test(String(name), false, String(error && error.message ? error.message : error), Date.now() - started, testIndex++);
    }
  }

  const pm = {
    environment,
    collectionVariables,
    globals,
    variables,
    request,
    response,
    test,
    expect,
    sendRequest,
    execution: {
      setNextRequest() { throw new Error("pm.execution.setNextRequest is not supported"); },
      skipRequest() { throw new Error("pm.execution.skipRequest is not supported"); },
    },
  };

  globalThis.pm = pm;

  globalThis.__nix_flushNow = function () {
    __nix_flush(JSON.stringify({
      request: {
        method: String(request.method),
        url: String(request.url),
        headers: request.headers.__items.map(function (header) {
          return { key: header.key, value: header.value };
        }),
      },
      scopes: {
        environment: environment.__data,
        collection: collectionVariables.__data,
        globals: globals.__data,
        runtime: variables.__data,
      },
    }));
  };
})();
