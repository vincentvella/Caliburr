// Shared by the app and its local server.
export type Kind = 'edit' | 'image' | 'verify' | 'report' | 'support' | 'feature';

/** `before` is only present when this item proposes changing the value. */
export type Fact = { label: string; value: string; before?: string };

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
  /** Hash of what the reviewer sees; an action is refused if the item no longer matches it. */
  rev: string;
};

export type Review = {
  rev: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  /** One of the kind's actions, or `leave` when Claude thinks none of them fits. */
  action?: string;
  confidence?: 'high' | 'medium' | 'low';
  reason?: string;
  sources?: string[];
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
