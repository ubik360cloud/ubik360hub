// One shape for every mailbox, whatever its source.

export type Address = { name?: string; address: string };

export type FolderRole = "inbox" | "sent" | "drafts" | "archive" | "trash" | "junk";

export type Folder = {
  /** Source folder path, e.g. "INBOX" or "INBOX.Sent". */
  path: string;
  name: string;
  role?: FolderRole;
  total: number;
  unread: number;
};

export type AttachmentInfo = {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  inline: boolean;
  contentId?: string;
};

export type MessageSummary = {
  /** Stable id across the hub: "<mailboxKey>:<folder>:<uid>". */
  id: string;
  mailbox: string;
  folder: string;
  uid: string;
  date: string;
  subject: string;
  from: Address;
  to: Address[];
  unread: boolean;
  flagged: boolean;
  answered: boolean;
  hasAttachments: boolean;
  size?: number;
  /** Aliases this mail was sent to (e.g. "orders@360printstudio.com"), when it came in through one. */
  aliases: string[];
};

export type MessageDetail = MessageSummary & {
  cc: Address[];
  bcc: Address[];
  messageId?: string;
  inReplyTo?: string;
  attachments: AttachmentInfo[];
};

export type MessageBody = { text?: string; html?: string };

export type OutgoingAttachment = {
  filename: string;
  contentType: string;
  /** base64 */
  content: string;
};

export type OutgoingMessage = {
  mailbox: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  text: string;
  html?: string;
  attachments: OutgoingAttachment[];
  replyTo?: { folder: string; uid: string };
  forwardOf?: { folder: string; uid: string };
};

export type ListQuery = {
  folder?: FolderRole;
  /** A folder's own path (e.g. a folder made for invoices); wins over folder. Hostinger mailboxes only. */
  folderPath?: string;
  page?: number;
  perPage?: number;
  unreadOnly?: boolean;
  flaggedOnly?: boolean;
  search?: string;
  since?: string;
};

export function makeId(mailbox: string, folder: string, uid: string): string {
  return `${mailbox}:${encodeURIComponent(folder)}:${uid}`;
}

export function parseId(id: string): { mailbox: string; folder: string; uid: string } | null {
  const [mailbox, folder, uid] = id.split(":");
  if (!mailbox || !folder || !uid) return null;
  return { mailbox, folder: decodeURIComponent(folder), uid };
}
