package workspace

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const (
	defaultAutoIndexMaxFiles      = 200
	defaultAutoIndexMaxFileBytes  = int64(256 << 10)
	defaultAutoIndexMaxTotalBytes = int64(4 << 20)
)

type DocumentSyncResult struct {
	Scanned   int
	Indexed   int
	Unchanged int
	Deleted   int
	Skipped   int
	Bytes     int64
}

type DocumentSyncer interface {
	Sync(ctx context.Context, workspaceID string) (DocumentSyncResult, error)
}

type DocumentIndexStore interface {
	DocumentSHA(ctx context.Context, workspaceID, path string) (string, error)
	ListAutoIndexedDocuments(ctx context.Context, workspaceID string) ([]DocumentIndex, error)
	DeleteDocument(ctx context.Context, workspaceID, path string) error
	UpsertDocument(ctx context.Context, document DocumentIndex) (DocumentIndex, error)
}

// AutoIndexer incrementally refreshes safe text-document snapshots from the
// tenant's persistent Workspace. It deliberately does not index arbitrary
// source/config files: the first version favors useful documentation while
// minimizing the chance that credentials are copied into the retrieval DB.
type AutoIndexer struct {
	Store         DocumentIndexStore
	StorageRoot   string
	MaxFiles      int
	MaxFileBytes  int64
	MaxTotalBytes int64
}

func NewAutoIndexer(store DocumentIndexStore, storageRoot string) *AutoIndexer {
	return &AutoIndexer{
		Store:         store,
		StorageRoot:   strings.TrimSpace(storageRoot),
		MaxFiles:      defaultAutoIndexMaxFiles,
		MaxFileBytes:  defaultAutoIndexMaxFileBytes,
		MaxTotalBytes: defaultAutoIndexMaxTotalBytes,
	}
}

func (i *AutoIndexer) Sync(ctx context.Context, workspaceID string) (DocumentSyncResult, error) {
	var result DocumentSyncResult
	if i == nil || i.Store == nil || strings.TrimSpace(i.StorageRoot) == "" {
		return result, nil
	}
	workspaceID = strings.TrimSpace(workspaceID)
	if !safeWorkspaceID(workspaceID) {
		return result, errors.New("invalid workspace id for document indexing")
	}
	maxFiles := i.MaxFiles
	if maxFiles <= 0 {
		maxFiles = defaultAutoIndexMaxFiles
	}
	maxFileBytes := i.MaxFileBytes
	if maxFileBytes <= 0 {
		maxFileBytes = defaultAutoIndexMaxFileBytes
	}
	maxTotalBytes := i.MaxTotalBytes
	if maxTotalBytes <= 0 {
		maxTotalBytes = defaultAutoIndexMaxTotalBytes
	}

	root := filepath.Join(filepath.Clean(i.StorageRoot), "tenants", workspaceID, "workspace")
	if _, err := os.Stat(root); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return result, nil
		}
		return result, fmt.Errorf("stat workspace for document indexing: %w", err)
	}

	existing, err := i.Store.ListAutoIndexedDocuments(ctx, workspaceID)
	if err != nil {
		return result, fmt.Errorf("list auto-indexed workspace documents: %w", err)
	}
	present := make(map[string]bool)

	err = filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if path == root {
			return nil
		}
		name := entry.Name()
		if entry.IsDir() {
			if ignoredAutoIndexDir(name) {
				result.Skipped++
				return filepath.SkipDir
			}
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 || !autoIndexDocumentName(name) {
			result.Skipped++
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		present[rel] = true
		if result.Scanned >= maxFiles || result.Bytes >= maxTotalBytes {
			result.Skipped++
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if info.Size() < 0 || info.Size() > maxFileBytes || result.Bytes+info.Size() > maxTotalBytes {
			result.Skipped++
			return nil
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if int64(len(content)) > maxFileBytes || result.Bytes+int64(len(content)) > maxTotalBytes {
			result.Skipped++
			return nil
		}
		result.Scanned++
		result.Bytes += int64(len(content))
		digest := sha256.Sum256(content)
		sha := hex.EncodeToString(digest[:])
		currentSHA, err := i.Store.DocumentSHA(ctx, workspaceID, rel)
		if err == nil && strings.EqualFold(currentSHA, sha) {
			result.Unchanged++
			return nil
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		title, summary := autoIndexMetadata(rel, string(content))
		pathDigest := sha256.Sum256([]byte(workspaceID + "\x00" + rel))
		document := DocumentIndex{
			ID:          "doc_auto_" + hex.EncodeToString(pathDigest[:12]),
			WorkspaceID: workspaceID,
			Path:        rel,
			Title:       title,
			Summary:     summary,
			ContentText: string(content),
			Tags:        []string{"auto-indexed"},
			SHA256:      sha,
			MimeType:    autoIndexMimeType(rel),
		}
		if _, err := i.Store.UpsertDocument(ctx, document); err != nil {
			return err
		}
		result.Indexed++
		return nil
	})
	if err != nil {
		return result, fmt.Errorf("sync workspace documents: %w", err)
	}
	for _, document := range existing {
		if present[document.Path] {
			continue
		}
		if err := i.Store.DeleteDocument(ctx, workspaceID, document.Path); err != nil {
			return result, fmt.Errorf("delete stale auto-indexed workspace document %q: %w", document.Path, err)
		}
		result.Deleted++
	}
	return result, nil
}

func safeWorkspaceID(value string) bool {
	if value == "" || len(value) > 128 {
		return false
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			continue
		}
		return false
	}
	return true
}

func ignoredAutoIndexDir(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	if strings.HasPrefix(lower, ".") {
		return true
	}
	switch lower {
	case "node_modules", "vendor", "dist", "build", "coverage", "tmp", "temp", "cache", "__pycache__":
		return true
	default:
		return false
	}
}

func autoIndexDocumentName(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	if lower == "" || strings.HasPrefix(lower, ".env") {
		return false
	}
	for _, marker := range []string{"secret", "credential", "password", "passwd", "token", "api-key", "api_key", "apikey", "private-key", "private_key"} {
		if strings.Contains(lower, marker) {
			return false
		}
	}
	switch strings.ToLower(filepath.Ext(lower)) {
	case ".md", ".mdx", ".txt", ".rst", ".adoc":
		return true
	default:
		return false
	}
}

func autoIndexMimeType(path string) string {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".md", ".mdx":
		return "text/markdown"
	case ".rst":
		return "text/x-rst"
	case ".adoc":
		return "text/asciidoc"
	default:
		return "text/plain"
	}
}

func autoIndexMetadata(path, content string) (string, string) {
	title := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "# ") {
			candidate := strings.TrimSpace(strings.TrimPrefix(trimmed, "# "))
			if candidate != "" {
				title = candidate
			}
			break
		}
	}
	if len(title) > 255 {
		title = title[:255]
	}

	parts := make([]string, 0, 4)
	length := 0
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "```") {
			if len(parts) > 0 {
				break
			}
			continue
		}
		if length+len(trimmed)+1 > 1200 {
			break
		}
		parts = append(parts, trimmed)
		length += len(trimmed) + 1
	}
	return title, strings.Join(parts, " ")
}
