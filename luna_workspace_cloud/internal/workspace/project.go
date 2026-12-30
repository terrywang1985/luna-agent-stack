package workspace

import (
	"context"
	"time"
)

type ProjectStatus string

const (
	ProjectActive   ProjectStatus = "active"
	ProjectPaused   ProjectStatus = "paused"
	ProjectArchived ProjectStatus = "archived"
)

type ProjectSource string

const (
	ProjectManual     ProjectSource = "manual"
	ProjectDiscovered ProjectSource = "discovered"
)

type Project struct {
	ID                  string
	WorkspaceID         string
	Name                string
	Description         string
	Status              ProjectStatus
	RootPath            string
	RepoURL             string
	Source              ProjectSource
	DiscoveryConfidence float64
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

type GoalProjectLink struct {
	WorkspaceID string
	GoalID      string
	ProjectID   string
	Relation    string
	CreatedAt   time.Time
}

type ProjectDiscoveryResult struct {
	Discovered int
	Updated    int
	Archived   int
	Projects   []Project
}

type ProjectDiscoverer interface {
	Discover(ctx context.Context, workspaceID string) (ProjectDiscoveryResult, error)
}
