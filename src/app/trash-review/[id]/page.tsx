import { notFound } from "next/navigation";
import { isSignedIn } from "@/lib/auth";
import { load } from "@/lib/trash-plan";
import Review from "./review";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isSignedIn())) notFound();
  const m = await load((await params).id).catch(() => null);
  if (!m || m.state !== "review" || Date.now() >= m.expires)
    return <main className="p-8">This review has expired or is no longer available.</main>;
  return <Review id={m.id} digest={m.digest} expires={m.expires} rows={m.entries.map(e => ({
    address: e.address, subject: e.subject, from: e.item.from, date: e.item.date, size: e.item.size,
  }))} />;
}
