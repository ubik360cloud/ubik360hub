import { MailApp } from "@/components/mail-app";
import { MAILBOXES } from "@/lib/config";

export const metadata = { title: "Mail · Ubik360Hub" };

export default async function MailPage({ searchParams }: { searchParams: Promise<{ mailbox?: string }> }) {
  const { mailbox } = await searchParams;
  const mailboxes = MAILBOXES.map(({ key, address, label, unit, color }) => ({ key, address, label, unit, color }));
  const start = mailbox && mailboxes.some((m) => m.key === mailbox) ? mailbox : "all";
  return <MailApp mailboxes={mailboxes} startMailbox={start} vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""} />;
}
