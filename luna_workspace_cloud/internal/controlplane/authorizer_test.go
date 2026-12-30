package controlplane

import (
	"context"
	"errors"
	"testing"

	"luna-cloud/internal/auth"
	"luna-cloud/internal/tenant"
)

func TestOpenAuthorizerRejectsEmptyIdentity(t *testing.T) {
	_, err := (OpenAuthorizer{}).Authorize(context.Background(), auth.Identity{})
	if !errors.Is(err, ErrAccountNotActive) {
		t.Fatalf("Authorize error=%v want ErrAccountNotActive", err)
	}
}

func TestOpenAuthorizerDerivesDevTenant(t *testing.T) {
	identity := auth.Identity{Issuer: "dev", Subject: "alice"}
	account, err := (OpenAuthorizer{}).Authorize(context.Background(), identity)
	if err != nil {
		t.Fatalf("Authorize: %v", err)
	}
	want := tenant.IDForIdentity(identity.Key())
	if account.TenantID != want || account.Plan != "dev" {
		t.Fatalf("account=%#v want tenant=%q plan=dev", account, want)
	}
}
