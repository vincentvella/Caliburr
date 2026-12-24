// Shared by the app and its local server.
export type Kind = 'edit' | 'image' | 'verify' | 'report' | 'support' | 'feature';

/** `before` is only present when this item proposes changing the value. */
export type Fact = { label: string; value: string; before?: string };

export type Evidence = {
  /** The source's own words. */
  quote: string;
  url: string;
  from: 'manufacturer' | 'retailer' | 'review' | 'forum';
  /** Whether the server found the quote on that page; missing when the page could not be read. */
  onPage?: boolean;
};

/** What Claude found out about one field. */
export type Check = {
  field: string;
  label: string;
  status: 'correct' | 'wrong' | 'missing' | 'unconfirmed';
  /** The value the evidence supports. Empty clears the field, or means nothing was found. */
  value: string;
  evidence: Evidence[];
};

export type Item = {
  /** `kind:table:id`, unique across queues. */
  key: string;
  kind: Kind;
  title: string;
  /** Changes on its own (votes, dates), so it is left out of `rev`. */
  note: string;
  facts: Fact[];
  body?: string;
  imageUrl?: string;
  /** Current values of the fields that can be fixed. Only for equipment waiting for verification. */
  fields?: Record<string, string | number | null>;
  /** Only for edits: every fixable field as it would be if the edit were approved. */
  proposed?: Record<string, string | number | null>;
  /** Hash of what the reviewer sees; an action is refused if the item no longer matches it. */
  rev: string;
};

/** A grinder or machine that a duplicate can be merged into. */
export type Target = { type: string; id: string; name: string; verified: boolean };

export type Review = {
  rev: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  /** One of the kind's actions, or `leave` when Claude thinks none of them fits. */
  action?: string;
  confidence?: 'high' | 'medium' | 'low';
  reason?: string;
  sources?: string[];
  /** Only for equipment edits and verification. */
  checks?: Check[];
  error?: string;
};

export const QUEUES: Record<Kind, { label: string; actions: Record<string, string> }> = {
  edit: { label: 'Equipment edits', actions: { approve: 'Approve', reject: 'Reject' } },
  image: { label: 'Images', actions: { approve: 'Approve', reject: 'Reject' } },
  verify: { label: 'Verification', actions: { verify: 'Verify' } },
  report: { label: 'Reports', actions: { resolved: 'Resolve', dismissed: 'Dismiss' } },
  support: { label: 'Support', actions: { resolved: 'Mark resolved' } },
  feature: { label: 'Feature requests', actions: { planned: 'Plan', done: 'Mark done' } },
};
export const KINDS = Object.keys(QUEUES) as Kind[];
