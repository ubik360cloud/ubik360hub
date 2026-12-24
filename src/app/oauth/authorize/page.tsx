import Image from "next/image";
import { redirect } from "next/navigation";
import { isSignedIn } from "@/lib/auth";
import { MAILBOXES } from "@/lib/config";
import { checkAuthRequest, connectorOff, issueConsent } from "@/lib/mcp/oauth";

// The page Claude sends Jose to when he adds the connector. The proxy has already made
// him sign in to the hub (code to his own mailbox); here he says yes or no.

type Search = Record<string, string | undefined>;

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Search> }) {
  const q = await searchParams;
  if (!(await isSignedIn())) {
    const qs = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => typeof e[1] === "string"));
    redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${qs}`)}`);
  }
  const checked = checkAuthRequest({
    clientId: q.client_id,
    redirectUri: q.redirect_uri,
    responseType: q.response_type,
    state: q.state,
    codeChallenge: q.code_challenge,
    codeChallengeMethod: q.code_challenge_method,
    resource: q.resource,
  });

  return (
    <main className="safe-top flex min-h-full items-center justify-center bg-paper px-6">
      <div className="w-full max-w-md rounded-xl bg-white p-8 shadow-sm ring-1 ring-line">
        <div className="mb-6 flex items-center gap-3">
          <Image src="/icon-192.png" alt="" width={44} height={44} className="rounded-lg" />
          <div>
            <h1 className="font-serif text-2xl leading-none">Ubik360Hub</h1>
            <p className="mt-1 text-sm text-neutral-500">Connect Claude to your mail</p>
          </div>
        </div>

        {connectorOff() ? (
          <p className="text-sm text-neutral-600">The Claude connector is turned off on this hub.</p>
        ) : !checked.ok ? (
          <p className="text-sm text-neutral-600">
            This sign-in link isn&apos;t valid ({checked.error}). Go back to Claude and try connecting again.
          </p>
        ) : (
          <form action="/api/oauth/authorize" method="post">
            {Object.entries({
              client_id: checked.req.clientId,
              redirect_uri: checked.req.redirectUri,
              response_type: "code",
              state: checked.req.state,
              code_challenge: checked.req.codeChallenge,
              code_challenge_method: checked.req.codeChallengeMethod,
              resource: checked.req.resource,
              consent: issueConsent(checked.req),
            }).map(([k, v]) => (v === undefined ? null : <input key={k} type="hidden" name={k} value={v} />))}
            <p className="text-sm text-neutral-700">
              <strong>{checked.client.name}</strong> ({new URL(checked.req.redirectUri).host}) wants to:
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-neutral-700">
              <li>Read the mail in your hub mailboxes, without marking it read</li>
              <li>Reply and send mail from them, after you approve each message in Claude</li>
              <li>Make folders, move mail into them and mark it read or unread</li>
              <li>Delete mail you ask it to: it goes to Trash first, and only mail already in Trash can be deleted for good</li>
            </ul>
            <p className="mt-3 text-xs text-neutral-500">
              Mailboxes: {MAILBOXES.map((m) => m.address).join(", ")}.
            </p>
            <div className="mt-6 flex gap-3">
              <button type="submit" name="decision" value="allow" className="btn-primary flex-1">
                Allow
              </button>
              <button type="submit" name="decision" value="deny" className="flex-1 rounded-md border border-line py-2 text-sm">
                Don&apos;t allow
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
