"use client";
import { useState } from "react";

type Row = { address: string; subject: string; from: string; date: string; size?: number };
export default function Review({ id, digest, expires, rows }: {
  id: string; digest: string; expires: number; rows: Row[];
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState("ready");
  const addresses = [...new Set(rows.map(r => r.address))];
  async function approve() {
    setState("sending");
    try {
      const response = await fetch("/api/mail/trash-approval", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, digest, confirm: "PERMANENTLY DELETE THIS PLAN" }),
      });
      setState(response.status === 204 ? "approved" : "check");
    } catch { setState("check"); }
  }
  return <main className="mx-auto max-w-xl space-y-5 px-5 py-10 text-slate-900 bg-white min-h-screen">
    <h1 className="text-3xl font-semibold">Review Trash</h1>
    <p className="rounded-xl bg-red-50 p-4 text-red-900">
      Approving allows permanent deletion of these <strong>{rows.length} messages</strong> across {addresses.length} mailboxes.
      This cannot be undone. New arrivals are excluded.
    </p>
    <p>Approval includes every listed message, even in closed groups. Open each mailbox to review. To change the selection, leave this page without approving and request a new review.</p>
    {addresses.map(address => {
      const group = rows.filter(r => r.address === address);
      return <details key={address} className="rounded-xl border border-slate-200">
        <summary className="cursor-pointer p-4 font-medium break-all">{address} ({group.length})</summary>
        <ol className="max-h-80 overflow-y-auto divide-y divide-slate-200">
          {group.map((row,i) => <li key={i} className="p-4 [overflow-wrap:anywhere]">
            <p dir="auto">{row.subject}</p>
            <p className="text-sm text-slate-600"><bdi>{row.from}</bdi> · {row.date} · {row.size} bytes</p>
          </li>)}
        </ol>
      </details>;
    })}
    {state === "approved" ? <p role="status">Approved for one hour. The Hub will check each message again before deletion.</p> :
      state === "check" ? <p role="alert">Approval could not be confirmed. Check the plan status before continuing.</p> :
      <>
        <p className="text-sm">Review expires at {new Date(expires).toISOString().slice(11,16)} UTC.</p>
        <label className="flex gap-3 py-3"><input type="checkbox" className="size-6 shrink-0" checked={confirmed}
          onChange={e => setConfirmed(e.target.checked)} />I approve all {rows.length} listed messages for permanent deletion. They cannot be recovered.</label>
        <button disabled={!confirmed || state !== "ready"} onClick={approve}
          className="w-full rounded-xl bg-red-800 p-4 font-semibold text-white disabled:opacity-40">
          {state === "sending" ? "Confirming…" : "Approve permanent deletion of " + rows.length + " messages"}
        </button>
      </>}
  </main>;
}
