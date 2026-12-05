// Phase-4 hook (docs/design/agent-teams-phase1.md, section 4): Telegram and web push go here later, and their callbacks
// call answerTeamApproval(). Nothing happens in phase 1. Callers never wait on these and never see them fail.

export interface NotifyRun {
  id: string;
  userId: string;
  teamId: string;
}
export interface NotifyCall {
  conversationId: string;
  approvalId: string;
  toolName: string;
}

/** A role's turn ended on an approval request. */
export async function notifyApproval(_run: NotifyRun, _role: string, _call: NotifyCall): Promise<void> {}

/** The run reached a final state (succeeded, failed or cancelled). */
export async function notifyRunEnded(_run: NotifyRun & { state: string }): Promise<void> {}
