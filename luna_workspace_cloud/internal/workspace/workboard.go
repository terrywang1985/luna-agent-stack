package workspace

import "time"

// BacklogItem records work worth remembering before it becomes an execution
// Task. It is intentionally project-centric and lightweight so an AI can file
// and maintain it during normal work without forcing every idea into a Goal.
type BacklogKind string

const (
	BacklogBug         BacklogKind = "bug"
	BacklogIdea        BacklogKind = "idea"
	BacklogImprovement BacklogKind = "improvement"
	BacklogTechDebt    BacklogKind = "tech_debt"
	BacklogResearch    BacklogKind = "research"
	BacklogOpportunity BacklogKind = "opportunity"
)

type BacklogStatus string

const (
	BacklogInbox   BacklogStatus = "inbox"
	BacklogBacklog BacklogStatus = "backlog"
	BacklogReady   BacklogStatus = "ready"
	BacklogDoing   BacklogStatus = "doing"
	BacklogWaiting BacklogStatus = "waiting"
	BacklogDone    BacklogStatus = "done"
)

type BacklogPriority string

const (
	BacklogP0 BacklogPriority = "p0"
	BacklogP1 BacklogPriority = "p1"
	BacklogP2 BacklogPriority = "p2"
	BacklogP3 BacklogPriority = "p3"
)

type BacklogItem struct {
	ID           string
	WorkspaceID  string
	ProjectID    string
	Kind         BacklogKind
	Title        string
	Context      string
	Priority     BacklogPriority
	Status       BacklogStatus
	Target       string
	Owner        string
	Dependencies string
	NextReviewAt time.Time
	Source       string
	Result       string
	CreatedBy    string
	CreatedAt    time.Time
	UpdatedAt    time.Time
}
