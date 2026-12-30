package workspace

import "context"

// Store is the persistence boundary for workspace continuity.
// Gateway code depends on this contract rather than a database implementation.
type Store interface {
	CreateGoal(ctx context.Context, goal Goal) error
	ListActiveGoals(ctx context.Context, workspaceID string) ([]Goal, error)
	ListGoals(ctx context.Context, workspaceID string) ([]Goal, error)
	GetGoal(ctx context.Context, workspaceID, goalID string) (Goal, error)
	UpdateGoal(ctx context.Context, goal Goal) error
	CompleteGoal(ctx context.Context, workspaceID, goalID string) error
	GetResumeContext(ctx context.Context, workspaceID, goalID string) (ResumeContext, error)
	ListTasks(ctx context.Context, goalID string) ([]Task, error)
	CreateTask(ctx context.Context, task Task) error
	UpdateTask(ctx context.Context, workspaceID, taskID string, status TaskStatus, result string) error
	SaveCheckpoint(ctx context.Context, checkpoint ContinuityCheckpoint) error
	DocumentSHA(ctx context.Context, workspaceID, path string) (string, error)
	ListAutoIndexedDocuments(ctx context.Context, workspaceID string) ([]DocumentIndex, error)
	DeleteDocument(ctx context.Context, workspaceID, path string) error
	UpsertDocument(ctx context.Context, document DocumentIndex) (DocumentIndex, error)
	SearchDocuments(ctx context.Context, workspaceID, goalID, query string, limit int) ([]DocumentIndex, error)
	CreateProject(ctx context.Context, project Project) error
	ListProjects(ctx context.Context, workspaceID string) ([]Project, error)
	GetProject(ctx context.Context, workspaceID, projectID string) (Project, error)
	UpdateProject(ctx context.Context, project Project) error
	UpsertDiscoveredProject(ctx context.Context, project Project) (Project, error)
	LinkGoalProject(ctx context.Context, workspaceID, goalID, projectID, relation string) error
	UnlinkGoalProject(ctx context.Context, workspaceID, goalID, projectID string) error
	ListGoalProjectLinks(ctx context.Context, workspaceID string) ([]GoalProjectLink, error)
	CreateBacklogItem(ctx context.Context, item BacklogItem) error
	GetBacklogItem(ctx context.Context, workspaceID, itemID string) (BacklogItem, error)
	ListBacklogItems(ctx context.Context, workspaceID, projectID, status, kind string, includeDone bool, limit int) ([]BacklogItem, error)
	UpdateBacklogItem(ctx context.Context, item BacklogItem) error
}

// ErrNotConfigured is returned until a persistence backend is wired.
// The interface exists first so Goal storage does not leak into MCP transport.
type ErrNotConfigured struct{}

func (ErrNotConfigured) Error() string { return "workspace continuity store is not configured" }
