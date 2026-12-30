package preview

import (
	"errors"
	"net/url"
	"testing"
)

func TestValidPort(t *testing.T) {
	for _, port := range []int{3000, 5173, 8000, 8080, 65535} {
		if !ValidPort(port) {
			t.Fatalf("expected port %d to be allowed", port)
		}
	}
	for _, port := range []int{22, 80, 443, 6379, 18765, 2375, 65536} {
		if ValidPort(port) {
			t.Fatalf("expected port %d to be blocked", port)
		}
	}
}

func TestNormalizeSlug(t *testing.T) {
	tests := map[string]string{
		"Snake Game":    "snake-game",
		"my_blog":       "my-blog",
		"  Terry Home ": "terry-home",
		"foo---bar":     "foo-bar",
	}
	for input, want := range tests {
		got, err := NormalizeSlug(input)
		if err != nil {
			t.Fatalf("NormalizeSlug(%q): %v", input, err)
		}
		if got != want {
			t.Fatalf("NormalizeSlug(%q)=%q want %q", input, got, want)
		}
	}
	for _, input := range []string{"ab", "admin", "www", "我的网站", "p0123456789abcdef01234567", "this-name-is-way-too-long-to-fit-in-a-preview-subdomain-name"} {
		if _, err := NormalizeSlug(input); !errors.Is(err, ErrInvalidSlug) {
			t.Fatalf("NormalizeSlug(%q) err=%v", input, err)
		}
	}
}

func TestRouteKeys(t *testing.T) {
	if !ValidRouteKey("dogfood") {
		t.Fatal("readable slug should be routable")
	}
	if !ValidRouteKey("p0123456789abcdef01234567") {
		t.Fatal("random preview id should remain routable")
	}
	if ValidRouteKey("no") || ValidRouteKey("bad.host") {
		t.Fatal("invalid route key accepted")
	}
}

func TestAppUpstream(t *testing.T) {
	base, _ := url.Parse("http://192.168.80.2:18765")
	got, err := AppUpstream(base, 8080)
	if err != nil {
		t.Fatal(err)
	}
	if got.String() != "http://192.168.80.2:8080" {
		t.Fatalf("got %s", got)
	}
}

func TestURLs(t *testing.T) {
	if got := PublicURL("preview.example.com", "dogfood"); got != "https://dogfood.preview.example.com" {
		t.Fatalf("got %s", got)
	}
	if got := PathURL("https://workspace.example.com", "pabc"); got != "https://workspace.example.com/p/pabc/" {
		t.Fatalf("got %s", got)
	}
}
