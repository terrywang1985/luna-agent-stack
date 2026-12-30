package workspace

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

type projectDiscoveryTestStore struct {
	projects map[string]Project
}

func (s *projectDiscoveryTestStore) ListProjects(_ context.Context, workspaceID string) ([]Project, error) {
	result := make([]Project, 0)
	for _, project := range s.projects {
		if project.WorkspaceID == workspaceID {
			result = append(result, project)
		}
	}
	return result, nil
}

func (s *projectDiscoveryTestStore) UpdateProject(_ context.Context, project Project) error {
	s.projects[project.RootPath] = project
	return nil
}

func (s *projectDiscoveryTestStore) UpsertDiscoveredProject(_ context.Context, project Project) (Project, error) {
	if existing, ok := s.projects[project.RootPath]; ok {
		if existing.Source == ProjectDiscovered {
			existing.DiscoveryConfidence = project.DiscoveryConfidence
			s.projects[project.RootPath] = existing
		}
		return s.projects[project.RootPath], nil
	}
	s.projects[project.RootPath] = project
	return project, nil
}

func TestFilesystemProjectDiscovererFindsSingleFileWorkspaceRootProject(t *testing.T) {
	storageRoot := t.TempDir()
	workspaceRoot := filepath.Join(storageRoot, "tenants", "ws_root", "workspace")
	if err := os.MkdirAll(filepath.Join(workspaceRoot, "browser", "downloads"), 0o755); err != nil {
		t.Fatal(err)
	}
	page := `<!doctype html><html><head><title>Ripple Hand — 手势水波</title></head><body>demo</body></html>`
	if err := os.WriteFile(filepath.Join(workspaceRoot, "index.html"), []byte(page), 0o644); err != nil {
		t.Fatal(err)
	}

	store := &projectDiscoveryTestStore{projects: map[string]Project{}}
	discoverer := NewFilesystemProjectDiscoverer(store, storageRoot)
	result, err := discoverer.Discover(context.Background(), "ws_root")
	if err != nil {
		t.Fatal(err)
	}
	if result.Discovered != 1 || len(result.Projects) != 1 {
		t.Fatalf("root discovery = %#v", result)
	}
	rootProject, ok := store.projects["."]
	if !ok {
		t.Fatalf("Workspace root project not discovered: %#v", store.projects)
	}
	if rootProject.Name != "Ripple Hand — 手势水波" || rootProject.RootPath != "." || rootProject.DiscoveryConfidence < 0.9 {
		t.Fatalf("root project = %#v", rootProject)
	}
	if _, exists := store.projects["browser"]; exists {
		t.Fatalf("reserved browser directory must not be a project: %#v", store.projects)
	}
}

func TestFilesystemProjectDiscovererDiscoversAndArchives(t *testing.T) {
	storageRoot := t.TempDir()
	workspaceRoot := filepath.Join(storageRoot, "tenants", "ws_test", "workspace")
	if err := os.MkdirAll(filepath.Join(workspaceRoot, "luna-cloud"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspaceRoot, "luna-cloud", "go.mod"), []byte("module example\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(workspaceRoot, "notes"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspaceRoot, "notes", "ideas.txt"), []byte("ideas\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(workspaceRoot, "node_modules"), 0o755); err != nil {
		t.Fatal(err)
	}

	store := &projectDiscoveryTestStore{projects: map[string]Project{}}
	discoverer := NewFilesystemProjectDiscoverer(store, storageRoot)
	first, err := discoverer.Discover(context.Background(), "ws_test")
	if err != nil {
		t.Fatal(err)
	}
	if first.Discovered != 2 || len(first.Projects) != 2 {
		t.Fatalf("first discovery = %#v", first)
	}
	if project := store.projects["luna-cloud"]; project.DiscoveryConfidence < 0.9 || project.Source != ProjectDiscovered {
		t.Fatalf("luna-cloud project = %#v", project)
	}

	renamed := store.projects["luna-cloud"]
	renamed.Name = "Luna Cloud"
	renamed.Status = ProjectArchived
	store.projects["luna-cloud"] = renamed
	second, err := discoverer.Discover(context.Background(), "ws_test")
	if err != nil {
		t.Fatal(err)
	}
	if second.Discovered != 0 || store.projects["luna-cloud"].Name != "Luna Cloud" || store.projects["luna-cloud"].Status != ProjectArchived {
		t.Fatalf("discovery should be idempotent and preserve human project state: %#v", second)
	}

	if err := os.RemoveAll(filepath.Join(workspaceRoot, "notes")); err != nil {
		t.Fatal(err)
	}
	third, err := discoverer.Discover(context.Background(), "ws_test")
	if err != nil {
		t.Fatal(err)
	}
	if third.Archived != 1 || store.projects["notes"].Status != ProjectArchived {
		t.Fatalf("third discovery = %#v projects=%#v", third, store.projects)
	}
}
