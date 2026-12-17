import "server-only";
import { del, get, put } from "@vercel/blob";

export interface PhotoStore {
  put(path: string, jpeg: Buffer): Promise<void>;
  get(path: string): Promise<ReadableStream<Uint8Array> | null>;
  delete(path: string): Promise<void>;
}

export function createBlobStore(sdk: {
  put: typeof put;
  get: typeof get;
  del: typeof del;
}): PhotoStore {
  return {
    async put(path, jpeg) {
      await sdk.put(path, jpeg, {
        access: "private",
        contentType: "image/jpeg",
        addRandomSuffix: false,
        allowOverwrite: false,
      });
    },
    async get(path) {
      const result = await sdk.get(path, { access: "private" });
      if (result?.statusCode !== 200) return null;
      if (
        result.blob.contentType !== "image/jpeg" ||
        result.blob.pathname !== path
      ) {
        await result.stream.cancel();
        return null;
      }
      return result.stream;
    },
    delete: (path) => sdk.del(path),
  };
}

export const privateBlob = createBlobStore({ put, get, del });
