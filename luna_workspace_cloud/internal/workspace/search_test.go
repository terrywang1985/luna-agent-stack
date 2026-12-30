package workspace

import (
	"reflect"
	"testing"
)

func TestSearchTermsBoundedAndDeduplicated(t *testing.T) {
	got := searchTerms("LocalApps SEO/GEO seo Cloudflare Pages Memory Context Retrieval Extra Ninth")
	want := []string{"localapps", "seo", "geo", "cloudflare", "pages", "memory", "context", "retrieval"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("searchTerms() = %#v, want %#v", got, want)
	}
}

func TestSearchTermsKeepsChinesePhrase(t *testing.T) {
	got := searchTerms("提升 localapps SEO/GEO 可见性")
	if len(got) == 0 || got[0] != "提升" {
		t.Fatalf("unexpected Chinese search terms: %#v", got)
	}
}
