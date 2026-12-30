package workspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
)

// MySQLStore persists workspace continuity records.
// It is deliberately independent from the model provider.
type MySQLStore struct {
	db *sql.DB
}

func NewMySQLStore(db *sql.DB) *MySQLStore {
	return &MySQLStore{db: db}
}

func (s *MySQLStore) CreateGoal(ctx context.Context, g Goal) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO workspace_goals(id,workspace_id,title,description,status,priority,created_by_agent) VALUES(?,?,?,?,?,?,?)`, g.ID, g.WorkspaceID, g.Title, g.Description, g.Status, g.Priority, "mcp")
	return err
}

func (s *MySQLStore) ListActiveGoals(ctx context.Context, workspaceID string) ([]Goal, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,workspace_id,title,COALESCE(description,''),status,priority,created_at,updated_at FROM workspace_goals WHERE workspace_id=? AND status IN ('active','waiting_user') ORDER BY priority DESC, updated_at DESC`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []Goal
	for rows.Next() {
		var g Goal
		if err := rows.Scan(&g.ID, &g.WorkspaceID, &g.Title, &g.Description, &g.Status, &g.Priority, &g.CreatedAt, &g.UpdatedAt); err != nil {
			return nil, err
		}
		result = append(result, g)
	}
	return result, rows.Err()
}

func (s *MySQLStore) ListGoals(ctx context.Context, workspaceID string) ([]Goal, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,workspace_id,title,COALESCE(description,''),status,priority,created_at,updated_at FROM workspace_goals WHERE workspace_id=? ORDER BY updated_at DESC`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []Goal
	for rows.Next() {
		var g Goal
		if err := rows.Scan(&g.ID, &g.WorkspaceID, &g.Title, &g.Description, &g.Status, &g.Priority, &g.CreatedAt, &g.UpdatedAt); err != nil {
			return nil, err
		}
		result = append(result, g)
	}
	return result, rows.Err()
}

func (s *MySQLStore) GetGoal(ctx context.Context, workspaceID, goalID string) (Goal, error) {
	var g Goal
	err := s.db.QueryRowContext(ctx, `SELECT id,workspace_id,title,COALESCE(description,''),status,priority,created_at,updated_at FROM workspace_goals WHERE workspace_id=? AND id=? LIMIT 1`, workspaceID, goalID).Scan(&g.ID, &g.WorkspaceID, &g.Title, &g.Description, &g.Status, &g.Priority, &g.CreatedAt, &g.UpdatedAt)
	return g, err
}

func (s *MySQLStore) UpdateGoal(ctx context.Context, g Goal) error {
	_, err := s.db.ExecContext(ctx, `UPDATE workspace_goals SET title=?,description=?,status=?,priority=? WHERE id=? AND workspace_id=?`, g.Title, g.Description, g.Status, g.Priority, g.ID, g.WorkspaceID)
	return err
}

func (s *MySQLStore) CompleteGoal(ctx context.Context, workspaceID, goalID string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE workspace_goals SET status='completed' WHERE id=? AND workspace_id=?`, goalID, workspaceID)
	return err
}

func (s *MySQLStore) GetResumeContext(ctx context.Context, workspaceID, goalID string) (ResumeContext, error) {
	var r ResumeContext
	r.GoalID = goalID
	var decisions, nextStep string
	err := s.db.QueryRowContext(ctx, `SELECT summary,COALESCE(decision_json,''),COALESCE(next_step,'') FROM workspace_checkpoints WHERE workspace_id=? AND goal_id=? ORDER BY created_at DESC LIMIT 1`, workspaceID, goalID).Scan(&r.Summary, &decisions, &nextStep)
	if err != nil {
		return r, err
	}
	if decisions != "" {
		_ = json.Unmarshal([]byte(decisions), &r.Decisions)
	}
	if nextStep != "" {
		r.NextSteps = []string{nextStep}
	}
	return r, nil
}

func (s *MySQLStore) ListTasks(ctx context.Context, goalID string) ([]Task, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,goal_id,title,status,COALESCE(result,''),created_at,updated_at FROM workspace_goal_tasks WHERE goal_id=? ORDER BY updated_at`, goalID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var tasks []Task
	for rows.Next() {
		var t Task
		if err := rows.Scan(&t.ID, &t.GoalID, &t.Title, &t.Status, &t.Result, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return nil, err
		}
		tasks = append(tasks, t)
	}
	return tasks, rows.Err()
}

func (s *MySQLStore) CreateTask(ctx context.Context, task Task) error {
	if _, err := s.db.ExecContext(ctx, `INSERT INTO workspace_goal_tasks(id,goal_id,title,status,result) VALUES(?,?,?,?,?)`, task.ID, task.GoalID, task.Title, task.Status, task.Result); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, `UPDATE workspace_goals SET updated_at=CURRENT_TIMESTAMP WHERE id=?`, task.GoalID)
	return err
}

func (s *MySQLStore) UpdateTask(ctx context.Context, workspaceID, taskID string, status TaskStatus, result string) error {
	res, err := s.db.ExecContext(ctx, `UPDATE workspace_goal_tasks t JOIN workspace_goals g ON g.id=t.goal_id SET t.status=?,t.result=? WHERE t.id=? AND g.workspace_id=?`, status, result, taskID, workspaceID)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		return sql.ErrNoRows
	}
	_, err = s.db.ExecContext(ctx, `UPDATE workspace_goals g JOIN workspace_goal_tasks t ON t.goal_id=g.id SET g.updated_at=CURRENT_TIMESTAMP WHERE t.id=? AND g.workspace_id=?`, taskID, workspaceID)
	if err != nil {
		return err
	}
	return nil
}

func (s *MySQLStore) DocumentSHA(ctx context.Context, workspaceID, path string) (string, error) {
	var sha string
	err := s.db.QueryRowContext(ctx, `SELECT COALESCE(sha256,'') FROM workspace_documents WHERE workspace_id=? AND path=? LIMIT 1`, workspaceID, path).Scan(&sha)
	return sha, err
}

func (s *MySQLStore) ListAutoIndexedDocuments(ctx context.Context, workspaceID string) ([]DocumentIndex, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,workspace_id,COALESCE(goal_id,''),path,title,COALESCE(summary,''),COALESCE(content_text,''),COALESCE(tags_json,JSON_ARRAY()),COALESCE(sha256,''),COALESCE(mime_type,''),created_at,updated_at FROM workspace_documents WHERE workspace_id=? AND JSON_CONTAINS(COALESCE(tags_json,JSON_ARRAY()), JSON_QUOTE('auto-indexed')) ORDER BY path`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]DocumentIndex, 0)
	for rows.Next() {
		var document DocumentIndex
		var tagsRaw []byte
		if err := rows.Scan(&document.ID, &document.WorkspaceID, &document.GoalID, &document.Path, &document.Title, &document.Summary, &document.ContentText, &tagsRaw, &document.SHA256, &document.MimeType, &document.CreatedAt, &document.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(tagsRaw, &document.Tags)
		result = append(result, document)
	}
	return result, rows.Err()
}

func (s *MySQLStore) DeleteDocument(ctx context.Context, workspaceID, path string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM workspace_documents WHERE workspace_id=? AND path=?`, workspaceID, path)
	return err
}

func (s *MySQLStore) UpsertDocument(ctx context.Context, document DocumentIndex) (DocumentIndex, error) {
	tagsJSON, err := json.Marshal(document.Tags)
	if err != nil {
		return DocumentIndex{}, err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO workspace_documents(id,workspace_id,goal_id,path,title,summary,content_text,tags_json,sha256,mime_type) VALUES(?,?,NULLIF(?,''),?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE goal_id=VALUES(goal_id),title=VALUES(title),summary=VALUES(summary),content_text=VALUES(content_text),tags_json=VALUES(tags_json),sha256=VALUES(sha256),mime_type=VALUES(mime_type)`, document.ID, document.WorkspaceID, document.GoalID, document.Path, document.Title, document.Summary, document.ContentText, string(tagsJSON), document.SHA256, document.MimeType)
	if err != nil {
		return DocumentIndex{}, err
	}
	return s.getDocumentByPath(ctx, document.WorkspaceID, document.Path)
}

func (s *MySQLStore) getDocumentByPath(ctx context.Context, workspaceID, path string) (DocumentIndex, error) {
	var document DocumentIndex
	var tagsRaw []byte
	err := s.db.QueryRowContext(ctx, `SELECT id,workspace_id,COALESCE(goal_id,''),path,title,COALESCE(summary,''),COALESCE(content_text,''),COALESCE(tags_json,JSON_ARRAY()),COALESCE(sha256,''),COALESCE(mime_type,''),created_at,updated_at FROM workspace_documents WHERE workspace_id=? AND path=? LIMIT 1`, workspaceID, path).Scan(&document.ID, &document.WorkspaceID, &document.GoalID, &document.Path, &document.Title, &document.Summary, &document.ContentText, &tagsRaw, &document.SHA256, &document.MimeType, &document.CreatedAt, &document.UpdatedAt)
	if err != nil {
		return document, err
	}
	_ = json.Unmarshal(tagsRaw, &document.Tags)
	return document, nil
}

func (s *MySQLStore) SearchDocuments(ctx context.Context, workspaceID, goalID, query string, limit int) ([]DocumentIndex, error) {
	limit = boundedSearchLimit(limit)
	where := `workspace_id=?`
	args := []any{workspaceID}
	if goalID != "" {
		where += ` AND (goal_id IS NULL OR goal_id=?)`
		args = append(args, goalID)
	}
	where, args = appendTextSearch(where, args, searchTerms(query), []string{"path", "title", "summary", "content_text", "CAST(tags_json AS CHAR)"})
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, `SELECT id,workspace_id,COALESCE(goal_id,''),path,title,COALESCE(summary,''),COALESCE(content_text,''),COALESCE(tags_json,JSON_ARRAY()),COALESCE(sha256,''),COALESCE(mime_type,''),created_at,updated_at FROM workspace_documents WHERE `+where+` ORDER BY updated_at DESC LIMIT ?`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]DocumentIndex, 0)
	for rows.Next() {
		var document DocumentIndex
		var tagsRaw []byte
		if err := rows.Scan(&document.ID, &document.WorkspaceID, &document.GoalID, &document.Path, &document.Title, &document.Summary, &document.ContentText, &tagsRaw, &document.SHA256, &document.MimeType, &document.CreatedAt, &document.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(tagsRaw, &document.Tags)
		result = append(result, document)
	}
	return result, rows.Err()
}

func (s *MySQLStore) CreateProject(ctx context.Context, project Project) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO workspace_projects(id,workspace_id,name,description,status,root_path,repo_url,source,discovery_confidence) VALUES(?,?,?,?,?,NULLIF(?,''),NULLIF(?,''),?,NULLIF(?,0))`, project.ID, project.WorkspaceID, project.Name, project.Description, project.Status, project.RootPath, project.RepoURL, project.Source, project.DiscoveryConfidence)
	return err
}

func (s *MySQLStore) ListProjects(ctx context.Context, workspaceID string) ([]Project, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,workspace_id,name,COALESCE(description,''),status,COALESCE(root_path,''),COALESCE(repo_url,''),source,COALESCE(discovery_confidence,0),created_at,updated_at FROM workspace_projects WHERE workspace_id=? ORDER BY FIELD(status,'active','paused','archived'), updated_at DESC, name`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]Project, 0)
	for rows.Next() {
		var project Project
		if err := rows.Scan(&project.ID, &project.WorkspaceID, &project.Name, &project.Description, &project.Status, &project.RootPath, &project.RepoURL, &project.Source, &project.DiscoveryConfidence, &project.CreatedAt, &project.UpdatedAt); err != nil {
			return nil, err
		}
		result = append(result, project)
	}
	return result, rows.Err()
}

func (s *MySQLStore) GetProject(ctx context.Context, workspaceID, projectID string) (Project, error) {
	var project Project
	err := s.db.QueryRowContext(ctx, `SELECT id,workspace_id,name,COALESCE(description,''),status,COALESCE(root_path,''),COALESCE(repo_url,''),source,COALESCE(discovery_confidence,0),created_at,updated_at FROM workspace_projects WHERE workspace_id=? AND id=? LIMIT 1`, workspaceID, projectID).Scan(&project.ID, &project.WorkspaceID, &project.Name, &project.Description, &project.Status, &project.RootPath, &project.RepoURL, &project.Source, &project.DiscoveryConfidence, &project.CreatedAt, &project.UpdatedAt)
	return project, err
}

func (s *MySQLStore) UpdateProject(ctx context.Context, project Project) error {
	res, err := s.db.ExecContext(ctx, `UPDATE workspace_projects SET name=?,description=?,status=?,root_path=NULLIF(?,''),repo_url=NULLIF(?,'') WHERE workspace_id=? AND id=?`, project.Name, project.Description, project.Status, project.RootPath, project.RepoURL, project.WorkspaceID, project.ID)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		if _, err := s.GetProject(ctx, project.WorkspaceID, project.ID); err != nil {
			return err
		}
	}
	return nil
}

func (s *MySQLStore) UpsertDiscoveredProject(ctx context.Context, project Project) (Project, error) {
	_, err := s.db.ExecContext(ctx, `INSERT INTO workspace_projects(id,workspace_id,name,description,status,root_path,repo_url,source,discovery_confidence) VALUES(?,?,?,?,?,NULLIF(?,''),NULLIF(?,''),'discovered',?) ON DUPLICATE KEY UPDATE repo_url=COALESCE(repo_url,VALUES(repo_url)),discovery_confidence=IF(source='discovered',VALUES(discovery_confidence),discovery_confidence)`, project.ID, project.WorkspaceID, project.Name, project.Description, project.Status, project.RootPath, project.RepoURL, project.DiscoveryConfidence)
	if err != nil {
		return Project{}, err
	}
	return s.getProjectByRootPath(ctx, project.WorkspaceID, project.RootPath)
}

func (s *MySQLStore) getProjectByRootPath(ctx context.Context, workspaceID, rootPath string) (Project, error) {
	var project Project
	err := s.db.QueryRowContext(ctx, `SELECT id,workspace_id,name,COALESCE(description,''),status,COALESCE(root_path,''),COALESCE(repo_url,''),source,COALESCE(discovery_confidence,0),created_at,updated_at FROM workspace_projects WHERE workspace_id=? AND root_path=? LIMIT 1`, workspaceID, rootPath).Scan(&project.ID, &project.WorkspaceID, &project.Name, &project.Description, &project.Status, &project.RootPath, &project.RepoURL, &project.Source, &project.DiscoveryConfidence, &project.CreatedAt, &project.UpdatedAt)
	return project, err
}

func (s *MySQLStore) LinkGoalProject(ctx context.Context, workspaceID, goalID, projectID, relation string) error {
	res, err := s.db.ExecContext(ctx, `INSERT INTO workspace_goal_projects(workspace_id,goal_id,project_id,relation) SELECT ?,g.id,p.id,? FROM workspace_goals g JOIN workspace_projects p ON p.id=? AND p.workspace_id=? WHERE g.id=? AND g.workspace_id=? ON DUPLICATE KEY UPDATE relation=VALUES(relation)`, workspaceID, relation, projectID, workspaceID, goalID, workspaceID)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		var count int
		if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM workspace_goal_projects WHERE workspace_id=? AND goal_id=? AND project_id=?`, workspaceID, goalID, projectID).Scan(&count); err != nil {
			return err
		}
		if count == 0 {
			return sql.ErrNoRows
		}
	}
	return nil
}

func (s *MySQLStore) UnlinkGoalProject(ctx context.Context, workspaceID, goalID, projectID string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM workspace_goal_projects WHERE workspace_id=? AND goal_id=? AND project_id=?`, workspaceID, goalID, projectID)
	return err
}

func (s *MySQLStore) ListGoalProjectLinks(ctx context.Context, workspaceID string) ([]GoalProjectLink, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT workspace_id,goal_id,project_id,relation,created_at FROM workspace_goal_projects WHERE workspace_id=? ORDER BY created_at`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]GoalProjectLink, 0)
	for rows.Next() {
		var link GoalProjectLink
		if err := rows.Scan(&link.WorkspaceID, &link.GoalID, &link.ProjectID, &link.Relation, &link.CreatedAt); err != nil {
			return nil, err
		}
		result = append(result, link)
	}
	return result, rows.Err()
}

func (s *MySQLStore) CreateBacklogItem(ctx context.Context, item BacklogItem) error {
	var nextReview any
	if !item.NextReviewAt.IsZero() {
		nextReview = item.NextReviewAt.UTC()
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO workspace_backlog_items(
		id,workspace_id,project_id,kind,title,context,priority,status,target,owner,dependencies,next_review_at,source,result,created_by
	) VALUES(?,?,NULLIF(?,''),?,?,?,?,?,NULLIF(?,''),NULLIF(?,''),?,?,NULLIF(?,''),?,?)`,
		item.ID, item.WorkspaceID, item.ProjectID, item.Kind, item.Title, item.Context, item.Priority, item.Status,
		item.Target, item.Owner, item.Dependencies, nextReview, item.Source, item.Result, item.CreatedBy)
	return err
}

func scanBacklogItem(scanner interface{ Scan(...any) error }) (BacklogItem, error) {
	var item BacklogItem
	var nextReview sql.NullTime
	err := scanner.Scan(
		&item.ID, &item.WorkspaceID, &item.ProjectID, &item.Kind, &item.Title, &item.Context,
		&item.Priority, &item.Status, &item.Target, &item.Owner, &item.Dependencies,
		&nextReview, &item.Source, &item.Result, &item.CreatedBy, &item.CreatedAt, &item.UpdatedAt,
	)
	if nextReview.Valid {
		item.NextReviewAt = nextReview.Time
	}
	return item, err
}

const backlogSelectColumns = `id,workspace_id,COALESCE(project_id,''),kind,title,COALESCE(context,''),priority,status,COALESCE(target,''),COALESCE(owner,''),COALESCE(dependencies,''),next_review_at,COALESCE(source,''),COALESCE(result,''),created_by,created_at,updated_at`

func (s *MySQLStore) GetBacklogItem(ctx context.Context, workspaceID, itemID string) (BacklogItem, error) {
	return scanBacklogItem(s.db.QueryRowContext(ctx, `SELECT `+backlogSelectColumns+` FROM workspace_backlog_items WHERE workspace_id=? AND id=? LIMIT 1`, workspaceID, itemID))
}

func (s *MySQLStore) ListBacklogItems(ctx context.Context, workspaceID, projectID, status, kind string, includeDone bool, limit int) ([]BacklogItem, error) {
	if limit < 1 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	where := []string{"workspace_id=?"}
	args := []any{workspaceID}
	if projectID != "" {
		where = append(where, "project_id=?")
		args = append(args, projectID)
	}
	if status != "" {
		where = append(where, "status=?")
		args = append(args, status)
	} else if !includeDone {
		where = append(where, "status<>'done'")
	}
	if kind != "" {
		where = append(where, "kind=?")
		args = append(args, kind)
	}
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, `SELECT `+backlogSelectColumns+` FROM workspace_backlog_items WHERE `+strings.Join(where, " AND ")+`
		ORDER BY FIELD(priority,'p0','p1','p2','p3'), next_review_at IS NULL, next_review_at, updated_at DESC LIMIT ?`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]BacklogItem, 0)
	for rows.Next() {
		item, err := scanBacklogItem(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *MySQLStore) UpdateBacklogItem(ctx context.Context, item BacklogItem) error {
	var nextReview any
	if !item.NextReviewAt.IsZero() {
		nextReview = item.NextReviewAt.UTC()
	}
	res, err := s.db.ExecContext(ctx, `UPDATE workspace_backlog_items SET
		project_id=NULLIF(?,''),kind=?,title=?,context=?,priority=?,status=?,target=NULLIF(?,''),owner=NULLIF(?,''),dependencies=?,next_review_at=?,source=NULLIF(?,''),result=?
		WHERE workspace_id=? AND id=?`,
		item.ProjectID, item.Kind, item.Title, item.Context, item.Priority, item.Status, item.Target, item.Owner,
		item.Dependencies, nextReview, item.Source, item.Result, item.WorkspaceID, item.ID)
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		if _, err := s.GetBacklogItem(ctx, item.WorkspaceID, item.ID); err != nil {
			return err
		}
	}
	return nil
}

func boundedSearchLimit(limit int) int {
	if limit <= 0 {
		return 8
	}
	if limit > 20 {
		return 20
	}
	return limit
}

func appendTextSearch(where string, args []any, terms, columns []string) (string, []any) {
	if len(terms) == 0 {
		return where, args
	}
	clauses := make([]string, 0, len(terms)*len(columns))
	for _, term := range terms {
		pattern := "%" + strings.ToLower(term) + "%"
		for _, column := range columns {
			clauses = append(clauses, "LOWER(COALESCE("+column+",'')) LIKE ?")
			args = append(args, pattern)
		}
	}
	return where + " AND (" + strings.Join(clauses, " OR ") + ")", args
}

func (s *MySQLStore) SaveCheckpoint(ctx context.Context, c ContinuityCheckpoint) error {
	if c.StateJSON == "" {
		c.StateJSON = "{}"
	}
	if c.DecisionJSON == "" {
		c.DecisionJSON = "{}"
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO workspace_checkpoints(id,workspace_id,goal_id,summary,state_json,decision_json,next_step,created_by) VALUES(?,?,?,?,?,?,?,?)`, c.ID, c.WorkspaceID, c.GoalID, c.Summary, c.StateJSON, c.DecisionJSON, c.NextStep, c.CreatedBy)
	if err != nil {
		return fmt.Errorf("save continuity checkpoint: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `UPDATE workspace_goals SET updated_at=CURRENT_TIMESTAMP WHERE id=? AND workspace_id=?`, c.GoalID, c.WorkspaceID); err != nil {
		return fmt.Errorf("touch goal after checkpoint: %w", err)
	}
	return nil
}
