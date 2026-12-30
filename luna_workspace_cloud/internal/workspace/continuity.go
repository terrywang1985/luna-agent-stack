package workspace

import "time"

// Goal continuity models the long-lived state shared by different AI brains.
// It intentionally does not contain planning or execution logic. ChatGPT,
// Claude, Grok or other models remain responsible for intelligence.
type GoalStatus string

const (
	GoalDraft       GoalStatus = "draft"
	GoalActive      GoalStatus = "active"
	GoalPaused      GoalStatus = "paused"
	GoalWaitingUser GoalStatus = "waiting_user"
	GoalCompleted   GoalStatus = "completed"
	GoalCancelled   GoalStatus = "cancelled"
)

type Goal struct {
	ID          string
	WorkspaceID string
	Title       string
	Description string
	Status      GoalStatus
	Priority    string
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

type ResumeContext struct {
	GoalID    string
	Summary   string
	Decisions []string
	Completed []string
	NextSteps []string
}
