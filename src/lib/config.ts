// The mailboxes the hub shows. Adding one is a line here plus, for Hostinger, a token that covers it.

export type BusinessUnit = "Ubik360" | "360 Print Studio" | "Ouner";

export type MailboxSource =
  | { kind: "hostinger"; tokenEnv: string }
  | { kind: "ouner" };

export type MailboxConfig = {
  /** Short stable key used in URLs and in the agent API. */
  key: string;
  address: string;
  label: string;
  unit: BusinessUnit;
  /** Dot color in the inbox list. */
  color: string;
  source: MailboxSource;
};

/**
 * Who the mail is from, per business unit. On 360 Print Studio Jose writes as
 * Manny Torres (his rule): his real name never goes out from those mailboxes,
 * not in the From line, not in a sign-off, not in an AI draft.
 */
export type Sender = { name: string; firstName: string; business: string };

const SENDERS: Record<BusinessUnit, Sender> = {
  Ubik360: { name: "Jose Villegas", firstName: "Jose", business: "Ubik360" },
  Ouner: { name: "Jose Villegas", firstName: "Jose", business: "Ouner" },
  "360 Print Studio": { name: "Manny Torres", firstName: "Manny", business: "360 Print Studio" },
};

export function senderFor(m: Pick<MailboxConfig, "unit">): Sender {
  return SENDERS[m.unit];
}

/** True where Jose's real name must never appear. */
export function usesPenName(m: Pick<MailboxConfig, "unit">): boolean {
  return m.unit === "360 Print Studio";
}

export const MAILBOXES: MailboxConfig[] = [
  {
    key: "jose-ubik",
    address: "jose@ubik360.com",
    label: "Jose · Ubik360",
    unit: "Ubik360",
    color: "#931F1D",
    source: { kind: "hostinger", tokenEnv: "HOSTINGER_MAIL_TOKEN_UBIK360" },
  },
  {
    key: "ouner-ubik",
    address: "ouner@ubik360.com",
    label: "Ouner · Ubik360",
    unit: "Ouner",
    color: "#659157",
    source: { kind: "hostinger", tokenEnv: "HOSTINGER_MAIL_TOKEN_UBIK360" },
  },
  {
    key: "jose-ouner",
    address: "jose@ouner.io",
    label: "Jose · Ouner",
    unit: "Ouner",
    color: "#3F6B35",
    source: { kind: "ouner" },
  },
  {
    key: "hello-360",
    address: "hello@360printstudio.com",
    label: "Hello · 360PS",
    unit: "360 Print Studio",
    color: "#1F4E79",
    source: { kind: "hostinger", tokenEnv: "HOSTINGER_MAIL_TOKEN_360PRINTSTUDIO" },
  },
  {
    key: "support-360",
    address: "support@360printstudio.com",
    label: "Support · 360PS",
    unit: "360 Print Studio",
    color: "#5B7DB1",
    source: { kind: "hostinger", tokenEnv: "HOSTINGER_MAIL_TOKEN_360PRINTSTUDIO" },
  },
  {
    key: "manny-go360",
    address: "manny@go.360printstudio.com",
    label: "Manny · go.360PS",
    unit: "360 Print Studio",
    color: "#B07A2A",
    source: { kind: "hostinger", tokenEnv: "HOSTINGER_MAIL_TOKEN_GO360" },
  },
];

// Hostinger aliases that deliver into a tracked mailbox (checked Dec 16, 2026).
// Mail sent to one of these shows a tag with the alias name in the inbox.
export const ALIASES: Record<string, string> = {
  "alerts@360printstudio.com": "hello@360printstudio.com",
  "marketing@360printstudio.com": "hello@360printstudio.com",
  "orders@360printstudio.com": "support@360printstudio.com",
  "admin@ubik360.com": "jose@ubik360.com",
};

/** The aliases of `mailboxAddress` that appear among these recipients. */
export function aliasesHit(mailboxAddress: string, recipients: { address: string }[]): string[] {
  const hits = new Set<string>();
  for (const r of recipients) {
    const a = r.address.trim().toLowerCase();
    if (ALIASES[a] === mailboxAddress) hits.add(a);
  }
  return [...hits];
}

export function mailboxByKey(key: string): MailboxConfig | undefined {
  return MAILBOXES.find((m) => m.key === key);
}

export function mailboxByAddress(address: string): MailboxConfig | undefined {
  const a = address.trim().toLowerCase();
  return MAILBOXES.find((m) => m.address === a);
}

/** A mailbox is usable once the secret its source needs is set. */
export function isConfigured(m: MailboxConfig): boolean {
  if (m.source.kind === "hostinger") return Boolean(process.env[m.source.tokenEnv]);
  return Boolean(process.env.OUNER_SUPABASE_URL && process.env.OUNER_SUPABASE_SECRET_KEY);
}

export const TIMEZONE = process.env.HUB_TIMEZONE || "America/Bogota";
