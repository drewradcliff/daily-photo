import assert from "node:assert/strict";
import { test } from "node:test";
import { linkFetch, linkUpload, takeLinkToken } from "@/lib/link-client";

test("strip the fragment and send credentials only in same-origin Bearer headers", async (t) => {
  const token = "a".repeat(64);
  const location = new URL(`https://fixture.invalid/album#${token}`);
  const history = {
    state: {},
    replaceState(_state: unknown, _title: string, path: string) {
      location.href = new URL(path, location).href;
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location, history },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  assert.equal(takeLinkToken(), token);
  assert.equal(location.href, "https://fixture.invalid/album");
  assert.equal(takeLinkToken(), "");

  const api = "/api/guest-album";
  const send = t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, api);
      assert.equal(
        new Headers(init.headers).get("authorization"),
        `Bearer ${token}`,
      );
      assert.equal(init.mode, "same-origin");
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.equal(init.referrerPolicy, "no-referrer");
      assert.equal(init.cache, "no-store");
      return new Response(null, { status: 204 });
    },
  );
  await linkFetch(api, token);
  await linkUpload(api, token, new File([], "test.jpg"));
  assert.equal(send.mock.callCount(), 2);
});
