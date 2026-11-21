export type ScriptSnippetPhase = "preRequest" | "tests";

export type ScriptSnippet = {
  id: string;
  label: string;
  phase: ScriptSnippetPhase;
  description: string;
  code: string;
};

export const SCRIPT_SNIPPETS: ScriptSnippet[] = [
  {
    id: "status-2xx",
    label: "Status is 2xx",
    phase: "tests",
    description: "Assert a successful HTTP status range.",
    code: `pm.test('status is 2xx', () => {
  pm.expect(pm.response.code).to.be.within([200, 299]);
});`,
  },
  {
    id: "json-field",
    label: "JSON field",
    phase: "tests",
    description: "Parse JSON and assert a required field.",
    code: `pm.test('response has expected field', () => {
  const data = pm.response.json();
  pm.expect(data).to.be.a('object');
  pm.expect(data.id).to.be.ok;
});`,
  },
  {
    id: "response-time",
    label: "Response time",
    phase: "tests",
    description: "Fail when the response is slower than 1 second.",
    code: `pm.test('responds under 1000ms', () => {
  pm.expect(pm.response.responseTime).to.be.below(1000);
});`,
  },
  {
    id: "content-type",
    label: "JSON content type",
    phase: "tests",
    description: "Check the response Content-Type header.",
    code: `pm.test('returns JSON', () => {
  pm.expect(pm.response.headers.get('content-type')).to.include('json');
});`,
  },
  {
    id: "save-token",
    label: "Save access token",
    phase: "tests",
    description: "Persist a token from the response into the environment.",
    code: `pm.test('save access token', () => {
  const data = pm.response.json();
  pm.expect(data.access_token).to.be.a('string');
  pm.environment.set('accessToken', data.access_token);
});`,
  },
  {
    id: "array-not-empty",
    label: "Array not empty",
    phase: "tests",
    description: "Assert an array response has at least one item.",
    code: `pm.test('array is not empty', () => {
  const data = pm.response.json();
  pm.expect(Array.isArray(data)).to.be.true;
  pm.expect(data.length).to.be.above(0);
});`,
  },
  {
    id: "log-response",
    label: "Log response summary",
    phase: "tests",
    description: "Write status, timing and headers to the Console tab.",
    code: `console.log('status', pm.response.code, pm.response.status, pm.response.responseTime + 'ms');
console.log('headers', pm.response.headers.toObject());`,
  },
  {
    id: "health-check",
    label: "Health check request",
    phase: "tests",
    description: "Send an auxiliary request and assert its status.",
    code: `pm.sendRequest(pm.environment.get('baseUrl') + '/health', function (error, response) {
  pm.test('health check succeeds', () => {
    pm.expect(error).to.be.null;
    pm.expect(response.code).to.equal(200);
  });
});`,
  },
  {
    id: "timestamp",
    label: "Request timestamp",
    phase: "preRequest",
    description: "Create a runtime timestamp variable for this send.",
    code: `pm.variables.set('timestamp', String(Date.now()));`,
  },
  {
    id: "request-id",
    label: "Request ID",
    phase: "preRequest",
    description: "Generate a unique request ID for tracing.",
    code: `const requestId = 'req-' + Date.now() + '-' + Math.floor(Math.random() * 100000);
pm.variables.set('requestId', requestId);
pm.request.headers.upsert({ key: 'X-Request-ID', value: requestId });`,
  },
  {
    id: "bearer-header",
    label: "Bearer from environment",
    phase: "preRequest",
    description: "Set the Authorization header from an environment token.",
    code: `const token = pm.environment.get('accessToken');
if (token) {
  pm.request.headers.upsert({ key: 'Authorization', value: 'Bearer ' + token });
}`,
  },
  {
    id: "no-cache",
    label: "Disable caching",
    phase: "preRequest",
    description: "Add no-cache headers to the outgoing request.",
    code: `pm.request.headers.upsert({ key: 'Cache-Control', value: 'no-cache' });
pm.request.headers.upsert({ key: 'Pragma', value: 'no-cache' });`,
  },
  {
    id: "log-request",
    label: "Log request",
    phase: "preRequest",
    description: "Log method, URL and headers before sending.",
    code: `console.log(pm.request.method, pm.request.url);
console.log('request headers', pm.request.headers.toObject());`,
  },
  {
    id: "collection-flag",
    label: "Set collection flag",
    phase: "preRequest",
    description: "Set a collection variable used by later requests.",
    code: `pm.collectionVariables.set('startedAt', new Date().toISOString());`,
  },
];
