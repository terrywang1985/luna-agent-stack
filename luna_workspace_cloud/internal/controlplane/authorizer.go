package controlplane

import (
	"context"
	"errors"
	"strings"

	"luna-cloud/internal/auth"
	"luna-cloud/internal/tenant"
)

var ErrAccountNotActive = errors.New("account not active")

type Account struct {
	UserID             uint64
	TenantID           string
	Status             string
	IsAdmin            bool
	Plan               string
	Credits            int64
	LunaToolCredits    int64
	BrowserToolCredits int64
	BrowserEnabled     bool
	PreviewSlots       int
}

type Authorizer interface {
	Authorize(ctx context.Context, identity auth.Identity) (Account, error)
}

// TenantAuthorizer is used only by trusted platform components after the
// runtime placement layer has already established a tenant identity. It must
// still verify that both the Luna account and Workspace are active.
type TenantAuthorizer interface {
	AuthorizeTenant(ctx context.Context, tenantID string) (Account, error)
}

type UserAuthorizer interface {
	AuthorizeUser(ctx context.Context, userID uint64) (Account, error)
}

type OpenAuthorizer struct{}

func (OpenAuthorizer) Authorize(_ context.Context, identity auth.Identity) (Account, error) {
	if strings.TrimSpace(identity.Issuer) == "" || strings.TrimSpace(identity.Subject) == "" {
		return Account{}, ErrAccountNotActive
	}
	return openAccount(tenant.IDForIdentity(identity.Key()))
}

func (OpenAuthorizer) AuthorizeTenant(_ context.Context, tenantID string) (Account, error) {
	if !tenant.ValidID(strings.TrimSpace(tenantID)) {
		return Account{}, ErrAccountNotActive
	}
	return openAccount(tenantID)
}

func (OpenAuthorizer) AuthorizeUser(_ context.Context, userID uint64) (Account, error) {
	if userID == 0 {
		return Account{}, ErrAccountNotActive
	}
	return Account{
		UserID:          userID,
		Status:          "active",
		Plan:            "dev",
		LunaToolCredits: 1,
		PreviewSlots:    1,
	}, nil
}

func openAccount(tenantID string) (Account, error) {
	return Account{
		TenantID:           tenantID,
		Status:             "active",
		Plan:               "dev",
		LunaToolCredits:    1,
		BrowserToolCredits: 2,
		BrowserEnabled:     true,
		PreviewSlots:       1,
	}, nil
}
