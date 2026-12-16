import Image from "next/image";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  return (
    <main className="safe-top flex min-h-full items-center justify-center bg-paper px-6">
      <form action="/api/login" method="post" className="w-full max-w-sm rounded-xl bg-white p-8 shadow-sm ring-1 ring-line">
        <div className="mb-6 flex items-center gap-3">
          <Image src="/icon-192.png" alt="" width={44} height={44} className="rounded-lg" />
          <div>
            <h1 className="font-serif text-2xl leading-none">Ubik360Hub</h1>
            <p className="mt-1 text-sm text-neutral-500">Sign in to your mail</p>
          </div>
        </div>
        <input type="hidden" name="next" value={next ?? "/mail"} />
        <label className="block text-sm font-medium" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none focus:border-brand"
        />
        {error && <p className="mt-2 text-sm text-brand">That password didn&apos;t work.</p>}
        <button type="submit" className="btn-primary mt-5 w-full">
          Sign in
        </button>
      </form>
    </main>
  );
}
