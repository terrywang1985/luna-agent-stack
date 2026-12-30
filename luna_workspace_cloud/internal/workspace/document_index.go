package workspace

import "time"

// DocumentIndex is a searchable snapshot/reference to a real Workspace
// document. The file remains the source of truth; SHA256 lets callers detect
// when indexed text may be stale. Semantic memory lives in internal/memory.
type DocumentIndex struct {
	ID          string
	WorkspaceID string
	GoalID      string
	Path        string
	Title       string
	Summary     string
	ContentText string
	Tags        []string
	SHA256      string
	MimeType    string
	CreatedAt   time.Time
	UpdatedAt   time.Time
}
