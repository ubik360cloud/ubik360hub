import Image from "next/image";
import { passwordEnabled } from "@/lib/auth";

type Search = { error?: string; next?: string; step?: string; wait?: string };

const input = "mt-1 w-full rounded-md border border-line px-3 py-2 outline-none focus:border-brand";
const owner = process.env.HUB_OWNER_EMAIL || "jose@ubik360.com";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { error, next, step, wait } = await searchParams;
  const nextValue = next ?? "/mail";
  const codeStep = step === "code";
  return (
    <main className="safe-top flex min-h-full items-center justify-center bg-paper px-6">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-sm ring-1 ring-line">
        <div className="mb-6 flex items-center gap-3">
          <Image src="/icon-192.png" alt="" width={44} height={44} className="rounded-lg" />
          <div>
            <h1 className="font-serif text-2xl leading-none">Ubik360Hub</h1>
            <p className="mt-1 text-sm text-neutral-500">Sign in to your mail</p>
          </div>
        </div>

        {codeStep ? (
          <form action="/api/login" method="post">
            <input type="hidden" name="next" value={nextValue} />
            <p className="text-sm text-neutral-600">
              {wait ? "A code was sent less than a minute ago. " : "We sent a code to "}
              {!wait && <strong>{owner}</strong>}
              {wait ? "Use that one, or try again shortly." : ". It works for 10 minutes."}
            </p>
            <label className="mt-4 block text-sm font-medium" htmlFor="code">
              Sign-in code
            </label>
            <input
              id="code"
              name="code"
              required
              autoFocus
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={12}
              className={`${input} font-mono tracking-widest uppercase`}
            />
            {error && <p className="mt-2 text-sm text-brand">That code didn&apos;t work. Ask for a new one.</p>}
            <button type="submit" className="btn-primary mt-5 w-full">
              Sign in
            </button>
          </form>
        ) : (
          <form action="/api/login/code" method="post">
            <input type="hidden" name="next" value={nextValue} />
            <p className="text-sm text-neutral-600">
              We&apos;ll email a sign-in code to <strong>{owner}</strong>.
            </p>
            {error === "send" && <p className="mt-2 text-sm text-brand">The code couldn&apos;t be sent. Try again.</p>}
            <button type="submit" className="btn-primary mt-5 w-full">
              Email me a code
            </button>
          </form>
        )}

        {codeStep && (
          <form action="/api/login/code" method="post" className="mt-3 text-center">
            <input type="hidden" name="next" value={nextValue} />
            <button type="submit" className="text-sm text-neutral-500 underline">
              Send a new code
            </button>
          </form>
        )}

        {passwordEnabled() && !codeStep && (
          <form action="/api/login" method="post" className="mt-6 border-t border-line pt-5">
            <input type="hidden" name="next" value={nextValue} />
            <label className="block text-sm font-medium" htmlFor="password">
              Or use your password
            </label>
            <input id="password" name="password" type="password" autoComplete="current-password" className={input} />
            {error === "1" && <p className="mt-2 text-sm text-brand">That password didn&apos;t work.</p>}
            <button type="submit" className="mt-3 w-full rounded-md border border-line py-2 text-sm">
              Sign in with password
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
