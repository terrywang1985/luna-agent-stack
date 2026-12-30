package tenant

import "testing"

func TestTenantIDStableAndOpaque(t *testing.T) {
	key := "https://issuer.example/\x00google-oauth2|123456"
	first := IDForIdentity(key)
	second := IDForIdentity(key)
	if first != second {
		t.Fatalf("tenant id is not stable: %q != %q", first, second)
	}
	if len(first) != 24 {
		t.Fatalf("tenant id length=%d want=24", len(first))
	}
	if first == key {
		t.Fatal("tenant id leaked identity key")
	}
}
