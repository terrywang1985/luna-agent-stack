package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"luna-cloud/internal/controlplane"
	"luna-cloud/internal/tenant"
)

type ClusterRegistry struct {
	directory    controlplane.WorkerDirectory
	controlToken string
	heartbeatTTL time.Duration
	client       *http.Client
}

func NewClusterRegistry(directory controlplane.WorkerDirectory, controlToken string, heartbeatTTL time.Duration) (*ClusterRegistry, error) {
	if directory == nil {
		return nil, errors.New("worker directory is required")
	}
	if strings.TrimSpace(controlToken) == "" {
		return nil, errors.New("worker control token is required")
	}
	if heartbeatTTL <= 0 {
		heartbeatTTL = 30 * time.Second
	}
	return &ClusterRegistry{
		directory:    directory,
		controlToken: controlToken,
		heartbeatTTL: heartbeatTTL,
		client:       &http.Client{Timeout: 15 * time.Second},
	}, nil
}

func (r *ClusterRegistry) ResolveTenant(ctx context.Context, tenantID string) (tenant.Target, error) {
	if !tenant.ValidID(tenantID) {
		return tenant.Target{}, tenant.ErrNotFound
	}
	worker, err := r.directory.AssignWorker(ctx, tenantID, r.heartbeatTTL)
	if err != nil {
		if errors.Is(err, controlplane.ErrNoWorkerAvailable) {
			return tenant.Target{}, fmt.Errorf("%w: no storage-compatible worker available", tenant.ErrNotFound)
		}
		return tenant.Target{}, err
	}
	upstream, err := workerTenantBaseURL(worker.AgentURL, tenantID)
	if err != nil {
		return tenant.Target{}, err
	}
	return tenant.Target{
		Subject:  tenantID,
		Upstream: upstream,
		Headers: map[string]string{
			"X-Luna-Worker-Token": r.controlToken,
		},
	}, nil
}

func (r *ClusterRegistry) RunningTenantIDs(ctx context.Context) ([]string, error) {
	workers, err := r.directory.ListWorkers(ctx)
	if err != nil {
		return nil, err
	}
	seen := map[string]struct{}{}
	var result []string
	for _, worker := range workers {
		if worker.Status != "online" && worker.Status != "draining" {
			continue
		}
		endpoint, err := joinWorkerURL(worker.AgentURL, "/v1/tenants")
		if err != nil {
			continue
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			continue
		}
		req.Header.Set("X-Luna-Worker-Token", r.controlToken)
		resp, err := r.client.Do(req)
		if err != nil {
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		resp.Body.Close()
		if readErr != nil || resp.StatusCode != http.StatusOK {
			continue
		}
		var payload struct {
			TenantIDs []string `json:"tenant_ids"`
		}
		if json.Unmarshal(body, &payload) != nil {
			continue
		}
		for _, tenantID := range payload.TenantIDs {
			if _, ok := seen[tenantID]; ok {
				continue
			}
			seen[tenantID] = struct{}{}
			result = append(result, tenantID)
		}
	}
	return result, nil
}

func (r *ClusterRegistry) StartTenant(ctx context.Context, tenantID string) error {
	worker, err := r.directory.AssignWorker(ctx, tenantID, r.heartbeatTTL)
	if err != nil {
		return err
	}
	endpoint, err := joinWorkerURL(worker.AgentURL, "/v1/tenants/"+tenantID+"/start")
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("X-Luna-Worker-Token", r.controlToken)
	resp, err := r.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("worker start tenant status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func (r *ClusterRegistry) StopTenant(ctx context.Context, tenantID string) error {
	worker, err := r.directory.WorkerForTenant(ctx, tenantID, r.heartbeatTTL)
	if err != nil {
		if errors.Is(err, controlplane.ErrNoWorkerAvailable) {
			return nil
		}
		return err
	}
	endpoint, err := joinWorkerURL(worker.AgentURL, "/v1/tenants/"+tenantID+"/stop")
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("X-Luna-Worker-Token", r.controlToken)
	resp, err := r.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("worker stop tenant status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func workerTenantBaseURL(agentURL, tenantID string) (*url.URL, error) {
	if len(tenantID) != 24 {
		return nil, errors.New("invalid tenant id")
	}
	base, err := url.Parse(strings.TrimRight(agentURL, "/"))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Host == "" {
		return nil, errors.New("invalid worker agent url")
	}
	base.Path = strings.TrimRight(base.Path, "/") + "/v1/tenants/" + tenantID
	base.RawQuery = ""
	base.Fragment = ""
	return base, nil
}

func joinWorkerURL(agentURL, path string) (string, error) {
	base, err := url.Parse(strings.TrimRight(agentURL, "/"))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Host == "" {
		return "", errors.New("invalid worker agent url")
	}
	base.Path = strings.TrimRight(base.Path, "/") + path
	base.RawQuery = ""
	base.Fragment = ""
	return base.String(), nil
}
