package tenant

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/url"
	"sync"
)

var ErrNotFound = errors.New("tenant not found")

type Target struct {
	Subject  string
	Upstream *url.URL
	Headers  map[string]string
}

type Registry interface {
	ResolveTenant(ctx context.Context, tenantID string) (Target, error)
}

type IdleRuntime interface {
	RunningTenantIDs(ctx context.Context) ([]string, error)
	StopTenant(ctx context.Context, tenantID string) error
}

func IDForIdentity(identityKey string) string {
	sum := sha256.Sum256([]byte(identityKey))
	return hex.EncodeToString(sum[:12])
}

type MemoryRegistry struct {
	mu      sync.RWMutex
	targets map[string]Target
}

func NewMemoryRegistry() *MemoryRegistry {
	return &MemoryRegistry{targets: make(map[string]Target)}
}

func (r *MemoryRegistry) Put(tenantID string, upstream *url.URL) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.targets[tenantID] = Target{Subject: tenantID, Upstream: upstream}
}

func (r *MemoryRegistry) ResolveTenant(_ context.Context, tenantID string) (Target, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	t, ok := r.targets[tenantID]
	if !ok {
		return Target{}, ErrNotFound
	}
	return t, nil
}
