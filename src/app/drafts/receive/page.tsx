import { DraftReceiver } from "@/components/draft-receiver";
import { MAILBOXES } from "@/lib/config";

export const metadata = { title: "Save draft · Ubik360Hub" };

// Opened by the 360 Print Studio admin's "Save draft with PDF" button. The admin hands the
// email over with postMessage; this page saves it, unsent, in Drafts through the hub's own
// signed-in session. It takes drafts from that site only, and only for its own mailboxes.
const SOURCES = [
  {
    origins: ["https://www.360printstudio.com", "https://360printstudio.com"],
    mailboxes: MAILBOXES.filter((m) => m.unit === "360 Print Studio").map((m) => ({ key: m.key, address: m.address })),
  },
];

export default function ReceiveDraftPage() {
  return <DraftReceiver sources={SOURCES} />;
}
