"use client";
import { useEffect, useState } from "react";
import { BellIcon } from "./icons";
import { api, postJson } from "./ui";

function b64ToUint8(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

type HookStatus = { mailbox: string; ok: boolean; note: string };

export function PushToggle() {
  const [state, setState] = useState<"unknown" | "on" | "off" | "unsupported" | "install" | "busy">("unknown");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return setState("unsupported");
    navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (isIos() && !isStandalone()) return setState("install");
    if (!("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
    navigator.serviceWorker.ready
      .then((r) => r.pushManager.getSubscription())
      .then((s) => setState(s ? "on" : "off"))
      .catch(() => setState("off"));
  }, []);

  async function turnOn() {
    setState("busy");
    setError("");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifications are blocked for this app.");
      const { publicKey } = await api<{ publicKey: string }>("/api/push/key");
      const reg = await navigator.serviceWorker.ready;
      const old = await reg.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(publicKey) });
      const res = await postJson<{ hooks: HookStatus[] }>("/api/push/subscribe", {
        subscription: sub.toJSON(),
        device: navigator.userAgent.slice(0, 80),
      });
      const missing = res.hooks.filter((h) => !h.ok);
      setNote(missing.length ? `Not covered yet: ${missing.map((h) => `${h.mailbox} (${h.note})`).join("; ")}` : "");
      setState("on");
    } catch (e) {
      setError((e as Error).message);
      setState("off");
    }
  }

  async function turnOff() {
    setState("busy");
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await postJson("/api/push/subscribe", { endpoint: sub.endpoint }, "DELETE").catch(() => {});
      await sub.unsubscribe();
    }
    setState("off");
  }

  if (state === "unsupported" || state === "unknown") return null;
  if (state === "install")
    return <p className="px-3 text-xs text-neutral-500">For new-mail alerts, add the hub to your Home Screen (Share, then Add to Home Screen).</p>;
  return (
    <div className="px-3">
      <button
        onClick={state === "on" ? turnOff : turnOn}
        disabled={state === "busy"}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-black/5"
      >
        <BellIcon className="h-4 w-4" />
        {state === "on" ? "Alerts on (tap to turn off)" : "Turn on new-mail alerts"}
      </button>
      {error && <p className="mt-1 text-xs text-brand">{error}</p>}
      {note && state === "on" && <p className="mt-1 text-xs text-neutral-500">{note}</p>}
    </div>
  );
}
