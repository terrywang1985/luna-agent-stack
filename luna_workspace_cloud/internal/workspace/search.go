package workspace

import (
	"strings"
	"unicode"
)

// searchTerms intentionally provides a small, backend-neutral first version.
// Store implementations can later move to FTS/embeddings without changing the
// public Workspace MCP operations.
func searchTerms(query string) []string {
	query = strings.TrimSpace(strings.ToLower(query))
	if query == "" {
		return nil
	}
	parts := strings.FieldsFunc(query, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsPunct(r) || unicode.IsSymbol(r)
	})
	seen := map[string]bool{}
	terms := make([]string, 0, 8)
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if len([]rune(part)) < 2 || seen[part] {
			continue
		}
		seen[part] = true
		terms = append(terms, part)
		if len(terms) == 8 {
			break
		}
	}
	if len(terms) == 0 {
		return []string{query}
	}
	return terms
}
