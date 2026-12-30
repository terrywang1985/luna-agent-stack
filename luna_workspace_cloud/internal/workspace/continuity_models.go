package workspace

import "time"

// Task is a concrete execution item owned by a long-lived Goal.
type TaskStatus string

const (
	TaskPending TaskStatus = "pending"
	TaskActive TaskStatus = "active"
	TaskCompleted TaskStatus = "completed"
	TaskBlocked TaskStatus = "blocked"
)

type Task struct {
	ID string
	GoalID string
	Title string
	Status TaskStatus
	Result string
	CreatedAt time.Time
	UpdatedAt time.Time
}

// Checkpoint stores AI working state rather than only filesystem snapshots.
type ContinuityCheckpoint struct {
	ID string
	WorkspaceID string
	GoalID string
	Summary string
	StateJSON string
	DecisionJSON string
	NextStep string
	CreatedBy string
	CreatedAt time.Time
}

// ActiveWorkspaceContext is returned when a new AI brain connects.
type ActiveWorkspaceContext struct {
	Goals []Goal
	Resume []ResumeContext
}
