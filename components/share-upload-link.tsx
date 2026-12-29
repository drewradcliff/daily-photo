"use client";

import { Copy, Download, QrCode } from "lucide-react";
import QRCode from "react-qr-code";
import { useRef, useState } from "react";
import {
  generateUploadLink,
  getUploadLink,
  revokeUploadLink,
} from "@/app/share-actions";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import {
  LINK_DAILY_ATTEMPTS,
  LINK_TOTAL_ATTEMPTS,
} from "@/lib/upload-link-limits";

type LinkState = Awaited<ReturnType<typeof getUploadLink>>;

export default function ShareUploadLink() {
  const [link, setLink] = useState<LinkState>(null);
  const [url, setUrl] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const qr = useRef<HTMLDivElement>(null);

  async function refresh() {
    setBusy(true);
    try {
      const next = await getUploadLink();
      setLink(next);
      if (!next?.active) setUrl("");
      if (next?.active && url) {
        // A second dashboard tab may have revoked/replaced this in-memory QR.
        try {
          const response = await fetch("/api/guest-upload", {
            method: "HEAD",
            headers: { authorization: `Bearer ${new URL(url).hash.slice(1)}` },
            credentials: "omit",
            cache: "no-store",
            referrerPolicy: "no-referrer",
          });
          if (response.status === 401) setUrl("");
        } catch {
          /* Preserve the already-generated URL during a transient outage. */
        }
      }
    } catch {
      setLink(null);
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    setBusy(true);
    setNote("");
    try {
      const token = await generateUploadLink();
      if (token) setUrl(`${window.location.origin}/upload#${token}`);
      else setNote("Couldn't create the link. Check if one is already active.");
      setLink(await getUploadLink());
    } catch {
      setNote("Couldn't create the link. Reopen sharing to check its status.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    setNote("");
    try {
      if (await revokeUploadLink()) {
        setUrl("");
        setConfirmRevoke(false);
        setLink(await getUploadLink());
        setNote("Link revoked. The old printed QR code no longer works.");
      } else setNote("Couldn't revoke the link. Try again.");
    } catch {
      setNote("Couldn't confirm the revocation. Reopen sharing to verify.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied.");
    } catch {
      setNote("Select and copy the link below.");
    }
  }

  async function download() {
    const svg = qr.current?.querySelector("svg");
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", "512");
    clone.setAttribute("height", "512");
    const objectURL = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(clone)], {
        type: "image/svg+xml;charset=utf-8",
      }),
    );
    try {
      const image = new Image();
      image.src = objectURL;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 640;
      const context = canvas.getContext("2d");
      if (!context) throw new Error();
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 640, 640);
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 64, 64, 512, 512);
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = "daily-photo-upload-qr.png";
      a.click();
    } catch {
      setNote("Couldn't save the QR code. Copy the upload link instead.");
    } finally {
      URL.revokeObjectURL(objectURL);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          setNote("");
          setConfirmRevoke(false);
          void refresh();
        }
      }}
    >
      <DialogTrigger asChild>
        <button
          aria-label="Share photo upload link"
          title="Share photo upload link"
          className="flex items-center gap-2 text-sm font-medium hover:text-stone-500"
        >
          <QrCode size={20} aria-hidden />{" "}
          <span className="hidden sm:inline">Share</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Share the frame</DialogTitle>
          <DialogDescription>
            Anyone with this QR code or link can add photos, without signing in.
            They cannot see your album.
          </DialogDescription>
        </DialogHeader>
        {busy && (
          <p role="status" className="text-sm">
            Working…
          </p>
        )}
        {!busy && link === null && (
          <p role="alert" className="text-sm">
            Sharing is unavailable. Try again later.
          </p>
        )}
        {!busy && link?.active === false && (
          <Button onClick={generate}>Generate upload QR code</Button>
        )}
        {link?.active && (
          <>
            {url ? (
              <>
                <div
                  ref={qr}
                  className="mx-auto rounded-xl border bg-white p-5"
                >
                  <QRCode
                    value={url}
                    size={192}
                    level="M"
                    aria-label="Photo upload QR code"
                  />
                </div>
                <p className="text-center text-xs text-muted-foreground">
                  Download and print this code, or send the link. It is shown
                  only in this session.
                </p>
                <input
                  aria-label="Upload link"
                  readOnly
                  value={url}
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  onFocus={(e) => e.target.select()}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={copy} className="gap-2">
                    <Copy size={16} /> Copy link
                  </Button>
                  <Button onClick={download} className="gap-2">
                    <Download size={16} /> Save QR
                  </Button>
                </div>
              </>
            ) : (
              <p className="rounded-lg bg-secondary p-3 text-sm">
                An upload link is active. Use the QR code or link you saved when
                generating it. To make a replacement, revoke this one first.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {link.todayRemaining} of {LINK_DAILY_ATTEMPTS} attempts left today
              · {link.remaining} of {LINK_TOTAL_ATTEMPTS} for this link.
            </p>
            {confirmRevoke ? (
              <div className="space-y-2 rounded-lg border p-3">
                <p className="text-sm">
                  Revoke this link? Printed copies and shared URLs will stop
                  working.
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => setConfirmRevoke(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={revoke}
                    disabled={busy}
                  >
                    Revoke link
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="outline"
                onClick={() => setConfirmRevoke(true)}
                disabled={busy}
              >
                Revoke link
              </Button>
            )}
          </>
        )}
        {note && (
          <p role="status" className="text-sm">
            {note}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
