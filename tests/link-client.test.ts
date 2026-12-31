import assert from "node:assert/strict";
import { test } from "node:test";
import {
  linkFetch,
  linkUpload,
  readLinkToken,
  takeLinkToken,
} from "@/lib/link-client";

test("family links survive refresh and copying while upload-only links clear the fragment", (t) => {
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
  assert.equal(readLinkToken(), token);
  assert.equal(location.href, `https://fixture.invalid/album#${token}`);
  assert.equal(readLinkToken(), token);
  location.hash = "b".repeat(64);
  assert.equal(readLinkToken(), "b".repeat(64));
  for (const hash of ["", "invalid", token + "x", token.toUpperCase()]) {
    location.href = `https://fixture.invalid/album?token=${token}#${hash}`;
    assert.equal(readLinkToken(), "");
  }

  location.href = `https://fixture.invalid/upload#${token}`;
  assert.equal(takeLinkToken(), token);
  assert.equal(location.href, "https://fixture.invalid/upload");
  assert.equal(takeLinkToken(), "");
});

test("send credentials only in same-origin Bearer headers", async (t) => {
  const token = "a".repeat(64);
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
