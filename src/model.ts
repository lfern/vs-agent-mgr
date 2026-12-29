/** Common model. The panel only knows these types, never an agent's own format. */

export interface Account {
  /** Unique across agents. */
  id: string;
  label: string;
}

export interface AgentSession {
  /** Unique across agents and profiles. */
  key: string;
  /** The agent's own session id. */
  id: string;
  agentId: string;
  agentLabel: string;
  account: Account;
  title: string;
  /** Folder the session was started in. It may no longer exist. */
  cwd: string;
  branch?: string;
  /** Last activity, epoch ms. */
  updatedAt: number;
  /** Started by a script or SDK rather than by a person. */
  automated: boolean;
}

/** What a running session last told us. */
export interface AgentSignal {
  sessionId: string;
  kind: 'done' | 'attention' | 'working';
  cwd: string;
  message?: string;
}

/** The account an agent would use in a folder. */
export interface DetectedAccount {
  /** Missing if the source is unknown. */
  account?: Account;
  /** Set by the folder itself, by the user's shell, or unknown because something failed. */
  source: 'folder' | 'default' | 'unknown';
}

/** Quota use of an account. Times are epoch ms. */
export interface Usage {
  weekPercent: number;
  weekResetsAt: number;
  fiveHourPercent?: number;
  fiveHourResetsAt?: number;
}

/** The same, as one of its sessions reports it. */
export interface UsageReading extends Usage {
  account: Account;
  sessionId: string;
  /** Grows when the session does something, so a repeated reading can be told apart. */
  activity: number;
}

/**
 * Commands are run in a terminal whose environment has SIGNAL_ENV and USAGE_ENV: files
 * where the agent leaves, in its own format, its latest event (for `parseSignal`) and its
 * latest quota data (for `parseUsage`).
 */
export interface AgentAdapter {
  readonly id: string;
  readonly label: string;
  /** Does in advance what would make the user wait later. */
  prepare(): Promise<void>;
  /** Finds and reads the agent's own history. Must never write to it. */
  listSessions(): Promise<AgentSession[]>;
  /** Shell command that resumes the session when run in its `cwd`. */
  resumeCommand(session: AgentSession): Promise<string>;
  /** Shell command that starts a new session when run in a repo. */
  newSessionCommand(accountId: string, cwd: string): Promise<string>;
  parseSignal(raw: string): AgentSignal | undefined;
  parseUsage(raw: string): UsageReading | undefined;
  /** Every account with history here. */
  listAccounts(): Promise<Account[]>;
  /** The account the user has set for a folder. It may have no history yet. */
  detectAccount(folder: string): Promise<DetectedAccount>;
  /** Asks the agent itself, without spending. Nothing if the account has no quota. */
  queryUsage(accountId: string): Promise<Usage | undefined>;
}

/** This version of the agent cannot be asked for its quota. */
export class UnsupportedError extends Error {}

export const SIGNAL_ENV = 'AGENT_MGR_SIGNAL';
export const USAGE_ENV = 'AGENT_MGR_USAGE';
