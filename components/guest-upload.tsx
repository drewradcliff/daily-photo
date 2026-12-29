"use client";

import { CheckCircle2, ImagePlus, Loader } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import PhotoPicker from "./photo-picker";
import { LINK_TOKEN_PATTERN } from "@/lib/upload-link-limits";

type Status = "checking" | "ready" | "invalid" | "limited" | "error";

function stateFor(code: number): Status {
  if (code === 204) return "ready";
  if (code === 401) return "invalid";
  if (code === 429) return "limited";
  return "error";
}

export default function GuestUpload() {
  const token = useRef<string | null>(null);
  const [status, setStatus] = useState<Status>("checking");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (token.current === null) {
      token.current = window.location.hash.slice(1);
      // Fragments never reach the server. Remove the capability from the
      // address bar/history after reading it; re-scan the QR after a reload.
      if (window.location.hash) {
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname,
        );
      }
    }
    const controller = new AbortController();
    const value = token.current;
    if (!LINK_TOKEN_PATTERN.test(value)) {
      queueMicrotask(() => {
        if (!controller.signal.aborted) setStatus("invalid");
      });
    } else {
      fetch("/api/guest-upload", {
        method: "HEAD",
        headers: { authorization: `Bearer ${value}` },
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      })
        .then((response) => setStatus(stateFor(response.status)))
        .catch(() => {
          if (!controller.signal.aborted) setStatus("error");
        });
    }
    return () => controller.abort();
  }, []);

  async function upload(file: File) {
    const response = await fetch("/api/guest-upload", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token.current}`,
        "content-type": "image/jpeg",
      },
      body: file,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    if (response.status === 204) return null;
    if (response.status === 401)
      return "This upload link is no longer available.";
    if (response.status === 429)
      return "The upload limit has been reached. Try again tomorrow or ask the frame owner.";
    if (
      response.status === 400 ||
      response.status === 413 ||
      response.status === 415
    )
      return "Choose a smaller or different photo.";
    return "Couldn't upload your photo. Please try again.";
  }

  return (
    <section className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 py-12 text-center">
      <div className="mx-auto rounded-3xl bg-secondary p-5">
        <ImagePlus size={36} aria-hidden />
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-widest text-muted-foreground">
          Daily Photo
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          Share a little moment.
        </h1>
        <p className="leading-relaxed text-muted-foreground">
          Add a photo to the frame. No account or sign-in needed.
        </p>
      </div>
      {status === "checking" && (
        <p role="status" className="flex items-center justify-center gap-2">
          <Loader size={16} className="animate-spin" /> Checking upload link…
        </p>
      )}
      {status === "invalid" && (
        <p role="alert" className="rounded-lg bg-secondary p-4 text-sm">
          This upload link is missing or no longer active. Scan the QR code
          again or ask the frame owner for a new link.
        </p>
      )}
      {status === "limited" && (
        <p role="alert" className="rounded-lg bg-secondary p-4 text-sm">
          This link has reached its upload limit. Try again tomorrow or ask the
          frame owner.
        </p>
      )}
      {status === "error" && (
        <p role="alert" className="rounded-lg bg-secondary p-4 text-sm">
          We couldn't check the link. Scan the QR code again when you're
          connected.
        </p>
      )}
      {status === "ready" && (
        <>
          {success && (
            <div
              role="status"
              className="flex items-center justify-center gap-2 rounded-lg bg-green-50 p-3 text-sm font-medium text-green-800"
            >
              <CheckCircle2 size={18} /> Photo added! It will sync to the frame
              when it connects.
            </div>
          )}
          <PhotoPicker
            guest
            upload={upload}
            onSuccess={() => setSuccess(true)}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Your photo is added to the private album and can appear on the
            display.
          </p>
        </>
      )}
    </section>
  );
}
