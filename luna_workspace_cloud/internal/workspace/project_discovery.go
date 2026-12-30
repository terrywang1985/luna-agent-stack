package workspace

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"os"
	"path"
	"path/filepath"
	"strings"
)

type ProjectRegistryStore interface {
	ListProjects(ctx context.Context, workspaceID string) ([]Project, error)
	UpdateProject(ctx context.Context, project Project) error
	UpsertDiscoveredProject(ctx context.Context, project Project) (Project, error)
}

type FilesystemProjectDiscoverer struct {
	Store       ProjectRegistryStore
	StorageRoot string
}

func NewFilesystemProjectDiscoverer(store ProjectRegistryStore, storageRoot string) *FilesystemProjectDiscoverer {
	return &FilesystemProjectDiscoverer{Store: store, StorageRoot: strings.TrimSpace(storageRoot)}
}

func (d *FilesystemProjectDiscoverer) Discover(ctx context.Context, workspaceID string) (ProjectDiscoveryResult, error) {
	var result ProjectDiscoveryResult
	if d == nil || d.Store == nil || strings.TrimSpace(d.StorageRoot) == "" {
		return result, nil
	}
	workspaceID = strings.TrimSpace(workspaceID)
	if !safeWorkspaceID(workspaceID) {
		return result, errors.New("invalid workspace id for project discovery")
	}
	root := filepath.Join(filepath.Clean(d.StorageRoot), "tenants", workspaceID, "workspace")
	entries, err := os.ReadDir(root)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return result, nil
		}
		return result, fmt.Errorf("read workspace for project discovery: %w", err)
	}

	existing, err := d.Store.ListProjects(ctx, workspaceID)
	if err != nil {
		return result, fmt.Errorf("list workspace projects: %w", err)
	}
	byRoot := make(map[string]Project, len(existing))
	for _, project := range existing {
		if project.RootPath != "" {
			byRoot[filepath.ToSlash(project.RootPath)] = project
		}
	}
	present := make(map[string]bool)

	// First-time users may create a small product directly in /workspace
	// (for example a single index.html). Treat the Workspace root as a project
	// only when it contains a strong application/project marker.
	if confidence, ok, err := rootProjectSignal(root); err != nil {
		return result, err
	} else if ok {
		rel := "."
		present[rel] = true
		digest := sha256.Sum256([]byte(workspaceID + "\x00" + rel))
		candidate := Project{
			ID:                  "project_" + hex.EncodeToString(digest[:12]),
			WorkspaceID:         workspaceID,
			Name:                projectNameHint(root, "Workspace Root"),
			Description:         "Discovered from the Workspace root.",
			Status:              ProjectActive,
			RootPath:            rel,
			Source:              ProjectDiscovered,
			DiscoveryConfidence: confidence,
		}
		stored, err := d.Store.UpsertDiscoveredProject(ctx, candidate)
		if err != nil {
			return result, fmt.Errorf("upsert discovered Workspace root project: %w", err)
		}
		if previous, exists := byRoot[rel]; !exists {
			result.Discovered++
		} else if previous.Status != stored.Status || previous.DiscoveryConfidence != stored.DiscoveryConfidence {
			result.Updated++
		}
	}

	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		if !entry.IsDir() || ignoredProjectDiscoveryDir(entry.Name()) {
			continue
		}
		rel := filepath.ToSlash(entry.Name())
		confidence, ok, err := projectDirectorySignal(filepath.Join(root, entry.Name()))
		if err != nil {
			return result, err
		}
		if !ok {
			continue
		}
		present[rel] = true
		digest := sha256.Sum256([]byte(workspaceID + "\x00" + rel))
		candidate := Project{
			ID:                  "project_" + hex.EncodeToString(digest[:12]),
			WorkspaceID:         workspaceID,
			Name:                projectNameHint(filepath.Join(root, entry.Name()), entry.Name()),
			Description:         "Discovered from Workspace directory " + rel + ".",
			Status:              ProjectActive,
			RootPath:            rel,
			Source:              ProjectDiscovered,
			DiscoveryConfidence: confidence,
		}
		stored, err := d.Store.UpsertDiscoveredProject(ctx, candidate)
		if err != nil {
			return result, fmt.Errorf("upsert discovered project %q: %w", rel, err)
		}
		if previous, exists := byRoot[rel]; !exists {
			result.Discovered++
		} else if previous.Status != stored.Status || previous.DiscoveryConfidence != stored.DiscoveryConfidence {
			result.Updated++
		}
	}

	for _, project := range existing {
		if project.Source != ProjectDiscovered || project.RootPath == "" || present[filepath.ToSlash(project.RootPath)] || project.Status == ProjectArchived {
			continue
		}
		project.Status = ProjectArchived
		if err := d.Store.UpdateProject(ctx, project); err != nil {
			return result, fmt.Errorf("archive disappeared project %q: %w", project.RootPath, err)
		}
		result.Archived++
	}

	result.Projects, err = d.Store.ListProjects(ctx, workspaceID)
	if err != nil {
		return result, fmt.Errorf("list discovered projects: %w", err)
	}
	return result, nil
}

func ignoredProjectDiscoveryDir(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	if lower == "" || strings.HasPrefix(lower, ".") {
		return true
	}
	switch lower {
	case "browser", "node_modules", "vendor", "dist", "build", "coverage", "tmp", "temp", "cache", "__pycache__", "backups", "backup":
		return true
	default:
		return false
	}
}

func projectDirectorySignal(path string) (float64, bool, error) {
	entries, err := os.ReadDir(path)
	if err != nil {
		return 0, false, err
	}
	if len(entries) == 0 {
		return 0, false, nil
	}
	markers := map[string]float64{
		".git":           0.98,
		"go.mod":         0.95,
		"package.json":   0.95,
		"pyproject.toml": 0.95,
		"cargo.toml":     0.95,
		"pom.xml":        0.95,
		"index.html":     0.90,
		"readme.md":      0.85,
		"readme.txt":     0.82,
		"manifest.json":  0.82,
		"dockerfile":     0.80,
	}
	confidence := 0.0
	meaningfulFiles := 0
	for _, entry := range entries {
		lower := strings.ToLower(entry.Name())
		if value, ok := markers[lower]; ok && value > confidence {
			confidence = value
		}
		if !entry.IsDir() && !strings.HasPrefix(lower, ".") {
			meaningfulFiles++
		}
	}
	if confidence > 0 {
		return confidence, true, nil
	}
	if meaningfulFiles > 0 {
		return 0.65, true, nil
	}
	return 0, false, nil
}

func rootProjectSignal(root string) (float64, bool, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return 0, false, err
	}
	markers := map[string]float64{
		".git":           0.98,
		"go.mod":         0.95,
		"package.json":   0.95,
		"pyproject.toml": 0.95,
		"cargo.toml":     0.95,
		"pom.xml":        0.95,
		"index.html":     0.90,
		"dockerfile":     0.80,
	}
	confidence := 0.0
	for _, entry := range entries {
		if value, ok := markers[strings.ToLower(entry.Name())]; ok && value > confidence {
			confidence = value
		}
	}
	return confidence, confidence > 0, nil
}

func projectNameHint(root, fallback string) string {
	if data, err := os.ReadFile(filepath.Join(root, "package.json")); err == nil && len(data) <= 1<<20 {
		var pkg struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(data, &pkg) == nil {
			if name := cleanProjectName(pkg.Name); name != "" {
				return name
			}
		}
	}
	if data, err := os.ReadFile(filepath.Join(root, "go.mod")); err == nil && len(data) <= 1<<20 {
		for _, line := range strings.Split(string(data), "\n") {
			fields := strings.Fields(line)
			if len(fields) == 2 && fields[0] == "module" {
				if name := cleanProjectName(path.Base(strings.TrimSpace(fields[1]))); name != "" && name != "." && name != "/" {
					return name
				}
				break
			}
		}
	}
	if data, err := os.ReadFile(filepath.Join(root, "index.html")); err == nil && len(data) <= 1<<20 {
		text := string(data)
		lower := strings.ToLower(text)
		if start := strings.Index(lower, "<title"); start >= 0 {
			if open := strings.Index(lower[start:], ">"); open >= 0 {
				bodyStart := start + open + 1
				if close := strings.Index(lower[bodyStart:], "</title>"); close >= 0 {
					if name := cleanProjectName(html.UnescapeString(text[bodyStart : bodyStart+close])); name != "" {
						return name
					}
				}
			}
		}
	}
	if name := cleanProjectName(fallback); name != "" {
		return name
	}
	return "Workspace Project"
}

func cleanProjectName(value string) string {
	value = strings.Join(strings.Fields(strings.TrimSpace(value)), " ")
	if len(value) > 120 {
		value = value[:120]
	}
	return value
}
