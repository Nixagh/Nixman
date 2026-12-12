# 12 — Script mẫu & project scripts

## 1. Script mẫu trong Nixman

Trong tab **Scripts → Pre-request / Tests**, menu **Snippets…** chèn ngay các mẫu
dưới đây. Toàn bộ dùng API `pm.*` được sandbox Boa hỗ trợ.

### Tests

**Status 2xx**

```js
pm.test('status is 2xx', () => {
  pm.expect(pm.response.code).to.be.within([200, 299]);
});
```

**JSON field**

```js
pm.test('response has expected field', () => {
  const data = pm.response.json();
  pm.expect(data).to.be.a('object');
  pm.expect(data.id).to.be.ok;
});
```

**Response time**

```js
pm.test('responds under 1000ms', () => {
  pm.expect(pm.response.responseTime).to.be.below(1000);
});
```

**Content-Type**

```js
pm.test('returns JSON', () => {
  pm.expect(pm.response.headers.get('content-type')).to.include('json');
});
```

**Lưu access token**

```js
pm.test('save access token', () => {
  const data = pm.response.json();
  pm.expect(data.access_token).to.be.a('string');
  pm.environment.set('accessToken', data.access_token);
});
```

Token được giữ in-memory và đánh dấu environment dirty; mở Environment editor và
Save để persist qua restart.

**Array không rỗng**

```js
pm.test('array is not empty', () => {
  const data = pm.response.json();
  pm.expect(Array.isArray(data)).to.be.true;
  pm.expect(data.length).to.be.above(0);
});
```

**Log response**

```js
console.log('status', pm.response.code, pm.response.status, pm.response.responseTime + 'ms');
console.log('headers', pm.response.headers.toObject());
```

**Health check bằng pm.sendRequest**

```js
pm.sendRequest(pm.environment.get('baseUrl') + '/health', function (error, response) {
  pm.test('health check succeeds', () => {
    pm.expect(error).to.be.null;
    pm.expect(response.code).to.equal(200);
  });
});
```

### Pre-request

**Timestamp**

```js
pm.variables.set('timestamp', String(Date.now()));
```

**Request ID + header**

```js
const requestId = 'req-' + Date.now() + '-' + Math.floor(Math.random() * 100000);
pm.variables.set('requestId', requestId);
pm.request.headers.upsert({ key: 'X-Request-ID', value: requestId });
```

**Bearer token từ environment**

```js
const token = pm.environment.get('accessToken');
if (token) {
  pm.request.headers.upsert({ key: 'Authorization', value: 'Bearer ' + token });
}
```

**No-cache**

```js
pm.request.headers.upsert({ key: 'Cache-Control', value: 'no-cache' });
pm.request.headers.upsert({ key: 'Pragma', value: 'no-cache' });
```

**Log request**

```js
console.log(pm.request.method, pm.request.url);
console.log('request headers', pm.request.headers.toObject());
```

**Collection flag**

```js
pm.collectionVariables.set('startedAt', new Date().toISOString());
```

> `pm.variables` là runtime scope (mất sau lần gửi); `pm.environment` /
> `pm.collectionVariables` được giữ in-memory và cần Save để persist. `pm.sendRequest`
> tối đa 10 lần/script và có thể tắt trong Settings → Scripts.

## 2. Project scripts (vận hành repo)

Các script Node trong `scripts/` dùng cho CI/release, không liên quan sandbox:

| Lệnh | Mục đích |
|---|---|
| `npm run verify` | Chạy frontend check, Rust fmt/clippy/test, cargo-deny, kiểm tra bindings |
| `npm run verify:ui` | Build app thật với identifier QA riêng, thao tác UI qua WebView2 CDP, xác nhận thư viện thật không đổi |
| `npm run check:bindings` | Regenerate bindings và fail nếu file thay đổi |
| `npm run release:build` | Build installer, checksum, copy artifacts vào `release/v<version>/`, tạo manifest |
| `npm run release:build -- --no-build` | Chỉ đóng gói artifacts đã build |
| `npm run version:bump -- 1.1.1` | Cập nhật version đồng bộ package/Cargo/Tauri |

`release:build` **không** tag, push hay publish — các bước đó vẫn làm thủ công sau
QA/dogfood.

`verify:ui` build app thật với identifier `dev.nixman.qa` (không đụng bản cài
`dev.nixman.app`), mở WebView2 ở port debug rồi chạy các spec trong
`scripts/ui-qa/specs/*.mjs`; screenshot và ảnh hiện trường ghi ở
`target/ui-qa/shots/`. Script fail nếu thư viện thật thay đổi trong lúc chạy. Cờ
hữu ích: `--spec=<tên>`, `--no-build`, `--keep` (giữ app mở), `--keep-data`,
`--identifier=<id>`, `--port=<n>`.
