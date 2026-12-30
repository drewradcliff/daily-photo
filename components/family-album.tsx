"use client";

import { CheckCircle2, Loader } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import PhotoPicker from "./photo-picker";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import {
  LINK_REVOKED,
  linkFetch,
  linkUpload,
  takeLinkToken,
} from "@/lib/link-client";

const API = "/api/guest-album";
// Each photo is a full JPEG, so load a few at a time on mobile connections.
const PAGE_SIZE = 8;

type Load = (path: string, signal?: AbortSignal) => Promise<Response | null>;

function AlbumPhoto({ id, load }: { id: string; load: Load }) {
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectURL: string | undefined;
    async function show() {
      try {
        const response = await load(`${API}/${id}`, controller.signal);
        if (!response) return;
        if (!response.ok) throw new Error();
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectURL = URL.createObjectURL(blob);
        setSrc(objectURL);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void show();
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [id, load]);

  return (
    <li className="flex aspect-[3/5] items-center justify-center overflow-hidden rounded-lg bg-secondary text-xs text-muted-foreground">
      {src ? (
        <Dialog>
          <DialogTrigger className="h-full w-full" aria-label="Enlarge photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt="Family album photo"
              className="h-full w-full object-contain"
            />
          </DialogTrigger>
          <DialogContent aria-describedby={undefined} className="pt-12">
            <DialogTitle className="sr-only">Family album photo</DialogTitle>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt="Family album photo"
              className="max-h-[75dvh] w-full object-contain"
            />
          </DialogContent>
        </Dialog>
      ) : failed ? (
        "Photo unavailable"
      ) : (
        <Loader size={16} className="animate-spin" aria-label="Loading photo" />
      )}
    </li>
  );
}

export default function FamilyAlbum() {
  const token = useRef<string | null>(null);
  const [status, setStatus] = useState<
    "loading" | "ready" | "invalid" | "error"
  >("loading");
  const [photos, setPhotos] = useState<string[]>([]);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [success, setSuccess] = useState(false);

  // Null means the link was denied; the album is removed from the page.
  const load = useCallback<Load>(async (path, signal) => {
    const response = token.current
      ? await linkFetch(path, token.current, { signal })
      : null;
    if (response && response.status !== 401) return response;
    if (!signal?.aborted) setStatus("invalid");
    return null;
  }, []);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const response = await load(API, signal);
        if (!response) return;
        if (!response.ok) throw new Error();
        const album: { photos: string[] } = await response.json();
        if (signal?.aborted) return;
        setPhotos(album.photos);
        setStatus("ready");
      } catch {
        if (!signal?.aborted) setStatus("error");
      }
    },
    [load],
  );

  useEffect(() => {
    token.current ??= takeLinkToken();
    // Opening another link in this tab only changes the fragment.
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) void refresh(controller.signal);
    });
    return () => {
      window.removeEventListener("hashchange", reload);
      controller.abort();
    };
  }, [refresh]);

  async function upload(file: File) {
    setSuccess(false);
    const error = await linkUpload(API, token.current ?? "", file);
    if (error === LINK_REVOKED) setStatus("invalid");
    return error;
  }

  return (
    <section className="flex w-full max-w-3xl flex-1 flex-col gap-6 py-6">
      <div className="space-y-2 text-center">
        <p className="text-sm font-medium uppercase tracking-widest text-muted-foreground">
          Daily Photo
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Family album</h1>
        {status === "ready" && (
          <p className="text-sm text-muted-foreground">
            Anyone with this link can view and add photos.
          </p>
        )}
      </div>
      {success && status !== "invalid" && (
        <p
          role="status"
          className="flex items-center justify-center gap-2 rounded-lg bg-green-50 p-3 text-sm font-medium text-green-800"
        >
          <CheckCircle2 size={18} aria-hidden /> Photo added to the album!
        </p>
      )}
      {status === "loading" && (
        <p role="status" className="flex items-center justify-center gap-2">
          <Loader size={16} className="animate-spin" /> Opening album…
        </p>
      )}
      {status === "invalid" && (
        <p
          role="alert"
          className="rounded-lg bg-secondary p-4 text-center text-sm"
        >
          This album link is missing or no longer active. Open the original link
          again or ask the frame owner for a new one.
        </p>
      )}
      {status === "error" && (
        <div role="alert" className="space-y-3 text-center text-sm">
          <p>We couldn't load the album. Check your connection.</p>
          <Button
            variant="outline"
            onClick={() => {
              setStatus("loading");
              void refresh();
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {status === "ready" && (
        <>
          <PhotoPicker
            guest
            upload={upload}
            onSuccess={() => {
              setSuccess(true);
              void refresh();
            }}
          />
          {photos.length ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {photos.slice(0, visible).map((id) => (
                <AlbumPhoto key={id} id={id} load={load} />
              ))}
            </ul>
          ) : (
            <p className="text-center text-muted-foreground">
              No photos yet. Add the first one!
            </p>
          )}
          {photos.length > visible && (
            <Button
              variant="outline"
              onClick={() => setVisible(visible + PAGE_SIZE)}
            >
              Show more photos
            </Button>
          )}
        </>
      )}
    </section>
  );
}
