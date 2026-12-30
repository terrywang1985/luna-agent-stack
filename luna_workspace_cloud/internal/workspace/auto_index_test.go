package workspace

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

type autoIndexTestStore struct {
	sha  map[string]string
	docs map[string]DocumentIndex
}

func (s *autoIndexTestStore) DocumentSHA(_ context.Context, workspaceID, path string) (string, error) {
	value, ok := s.sha[workspaceID+"/"+path]
	if !ok {
		return "", sql.ErrNoRows
	}
	return value, nil
}

func (s *autoIndexTestStore) ListAutoIndexedDocuments(_ context.Context, workspaceID string) ([]DocumentIndex, error) {
	result := make([]DocumentIndex, 0)
	prefix := workspaceID + "/"
	for key, document := range s.docs {
		if len(key) >= len(prefix) && key[:len(prefix)] == prefix {
			result = append(result, document)
		}
	}
	return result, nil
}

func (s *autoIndexTestStore) DeleteDocument(_ context.Context, workspaceID, path string) error {
	key := workspaceID + "/" + path
	delete(s.sha, key)
	delete(s.docs, key)
	return nil
}

func (s *autoIndexTestStore) UpsertDocument(_ context.Context, document DocumentIndex) (DocumentIndex, error) {
	key := document.WorkspaceID + "/" + document.Path
	s.sha[key] = document.SHA256
	s.docs[key] = document
	return document, nil
}

func TestAutoIndexerDetectsMarkdownChanges(t *testing.T) {
	storageRoot := t.TempDir()
	workspaceRoot := filepath.Join(storageRoot, "tenants", "ws_test", "workspace")
	if err := os.MkdirAll(filepath.Join(workspaceRoot, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	docPath := filepath.Join(workspaceRoot, "docs", "design.md")
	if err := os.WriteFile(docPath, []byte("# Design\n\nFirst version.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspaceRoot, "docs", "api-token.md"), []byte("must not index"), 0o644); err != nil {
		t.Fatal(err)
	}
	store := &autoIndexTestStore{sha: map[string]string{}, docs: map[string]DocumentIndex{}}
	indexer := NewAutoIndexer(store, storageRoot)

	first, err := indexer.Sync(context.Background(), "ws_test")
	if err != nil {
		t.Fatal(err)
	}
	if first.Indexed != 1 || first.Unchanged != 0 {
		t.Fatalf("first sync = %#v", first)
	}
	doc := store.docs["ws_test/docs/design.md"]
	if doc.Title != "Design" || doc.SHA256 == "" || doc.MimeType != "text/markdown" {
		t.Fatalf("indexed document = %#v", doc)
	}
	oldSHA := doc.SHA256

	second, err := indexer.Sync(context.Background(), "ws_test")
	if err != nil {
		t.Fatal(err)
	}
	if second.Indexed != 0 || second.Unchanged != 1 {
		t.Fatalf("second sync = %#v", second)
	}

	if err := os.WriteFile(docPath, []byte("# Design\n\nSecond version.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	third, err := indexer.Sync(context.Background(), "ws_test")
	if err != nil {
		t.Fatal(err)
	}
	if third.Indexed != 1 || third.Unchanged != 0 {
		t.Fatalf("third sync = %#v", third)
	}
	if updated := store.docs["ws_test/docs/design.md"]; updated.SHA256 == oldSHA || updated.Summary != "Second version." {
		t.Fatalf("updated document = %#v", updated)
	}
	if _, exists := store.docs["ws_test/docs/api-token.md"]; exists {
		t.Fatal("sensitive filename was automatically indexed")
	}

	if err := os.Remove(docPath); err != nil {
		t.Fatal(err)
	}
	fourth, err := indexer.Sync(context.Background(), "ws_test")
	if err != nil {
		t.Fatal(err)
	}
	if fourth.Deleted != 1 {
		t.Fatalf("fourth sync = %#v", fourth)
	}
	if _, exists := store.docs["ws_test/docs/design.md"]; exists {
		t.Fatal("deleted source document remained in auto index")
	}
}

func TestAutoIndexerRejectsUnsafeWorkspaceID(t *testing.T) {
	store := &autoIndexTestStore{sha: map[string]string{}, docs: map[string]DocumentIndex{}}
	indexer := NewAutoIndexer(store, t.TempDir())
	if _, err := indexer.Sync(context.Background(), "../other"); err == nil {
		t.Fatal("unsafe workspace id should be rejected")
	}
}
