package browser

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"time"

	"luna-cloud/internal/controlplane"
	"luna-cloud/internal/tenant"
)

type ClusterManager struct {
	directory    controlplane.WorkerDirectory
	controlToken string
	heartbeatTTL time.Duration
}

func NewClusterManager(directory controlplane.WorkerDirectory, controlToken string, heartbeatTTL time.Duration) (*ClusterManager, error) {
	if directory == nil {
		return nil, errors.New("worker directory is required")
	}
	if strings.TrimSpace(controlToken) == "" {
		return nil, errors.New("worker control token is required")
	}
	if heartbeatTTL <= 0 {
		heartbeatTTL = 30 * time.Second
	}
	return &ClusterManager{directory: directory, controlToken: controlToken, heartbeatTTL: heartbeatTTL}, nil
}

func (m *ClusterManager) ResolveTenant(ctx context.Context, tenantID string) (Target, error) {
	if !tenant.ValidID(tenantID) {
		return Target{}, errors.New("invalid tenant id")
	}
	worker, err := m.directory.AssignWorker(ctx, tenantID, m.heartbeatTTL)
	if err != nil {
		return Target{}, err
	}
	base, err := url.Parse(strings.TrimRight(worker.AgentURL, "/"))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Host == "" {
		return Target{}, errors.New("invalid worker agent url")
	}
	base.Path = strings.TrimRight(base.Path, "/") + "/v1/tenants/" + tenantID + "/browser"
	base.RawQuery = ""
	base.Fragment = ""
	return Target{
		TenantID: tenantID,
		Upstream: base,
		Headers: map[string]string{
			"X-Luna-Worker-Token": m.controlToken,
		},
	}, nil
}
