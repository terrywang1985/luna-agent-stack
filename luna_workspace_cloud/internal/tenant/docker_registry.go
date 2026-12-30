package tenant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type DockerConfig struct {
	Image             string
	NetworkPrefix     string
	StorageRoot       string
	Memory            string
	ActiveMemory      string
	BurstMemory       string
	ActiveIdleTimeout time.Duration
	BurstCooldown     time.Duration
	CPUs              string
	PidsLimit         string
	ReadyTimeout      time.Duration
}

type DockerRegistry struct {
	cfg            DockerConfig
	mu             sync.Mutex
	resourceMu     sync.Mutex
	resourceStates map[string]*resourceState
}

type dockerInspect struct {
	State struct {
		Running bool `json:"Running"`
		Health  *struct {
			Status string `json:"Status"`
		} `json:"Health"`
	} `json:"State"`
	HostConfig struct {
		Memory int64 `json:"Memory"`
	} `json:"HostConfig"`
	NetworkSettings struct {
		Networks map[string]struct {
			IPAddress string `json:"IPAddress"`
		} `json:"Networks"`
	} `json:"NetworkSettings"`
}

func NewDockerRegistry(cfg DockerConfig) (*DockerRegistry, error) {
	if cfg.Image == "" {
		cfg.Image = "luna-worker:latest"
	}
	if cfg.NetworkPrefix == "" {
		cfg.NetworkPrefix = "luna-tenant-"
	}
	if cfg.StorageRoot == "" {
		cfg.StorageRoot = "/mnt/luna-workspaces"
	}
	if cfg.Memory == "" {
		cfg.Memory = "512m"
	}
	if cfg.ActiveMemory == "" {
		cfg.ActiveMemory = "1g"
	}
	if cfg.BurstMemory == "" {
		cfg.BurstMemory = "1536m"
	}
	if cfg.ActiveIdleTimeout <= 0 {
		cfg.ActiveIdleTimeout = 15 * time.Minute
	}
	if cfg.BurstCooldown <= 0 {
		cfg.BurstCooldown = 2 * time.Minute
	}
	if cfg.CPUs == "" {
		cfg.CPUs = "0.75"
	}
	if cfg.PidsLimit == "" {
		cfg.PidsLimit = "256"
	}
	if cfg.ReadyTimeout <= 0 {
		cfg.ReadyTimeout = 15 * time.Second
	}
	if !filepath.IsAbs(cfg.StorageRoot) {
		return nil, errors.New("storage root must be absolute")
	}
	return &DockerRegistry{cfg: cfg, resourceStates: make(map[string]*resourceState)}, nil
}

func (r *DockerRegistry) ResolveTenant(ctx context.Context, tenantID string) (Target, error) {
	if !ValidID(tenantID) {
		return Target{}, ErrNotFound
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	networkName := r.cfg.NetworkPrefix + tenantID
	containerName := "luna-" + tenantID
	if err := r.ensureNetwork(ctx, networkName); err != nil {
		return Target{}, err
	}
	if err := r.ensureStorage(tenantID); err != nil {
		return Target{}, err
	}

	info, err := r.inspect(ctx, containerName)
	if err != nil {
		if !isNoSuchContainer(err) {
			return Target{}, err
		}
		if err := r.create(ctx, tenantID, containerName, networkName); err != nil {
			return Target{}, err
		}
		info, err = r.inspect(ctx, containerName)
		if err != nil {
			return Target{}, err
		}
	} else {
		if _, ok := info.NetworkSettings.Networks[networkName]; !ok {
			if _, err := dockerCommand(ctx, "network", "connect", networkName, containerName); err != nil {
				return Target{}, fmt.Errorf("connect tenant worker to private network: %w", err)
			}
			info, err = r.inspect(ctx, containerName)
			if err != nil {
				return Target{}, err
			}
		}
		if !info.State.Running {
			if _, err := dockerCommand(ctx, "start", containerName); err != nil {
				return Target{}, fmt.Errorf("start tenant worker: %w", err)
			}
			info, err = r.inspect(ctx, containerName)
			if err != nil {
				return Target{}, err
			}
		}
	}

	ip := networkIP(info, networkName)
	if ip == "" {
		return Target{}, errors.New("tenant worker has no private network ip")
	}
	if err := r.waitReady(ctx, ip); err != nil {
		return Target{}, err
	}
	upstream, _ := url.Parse("http://" + net.JoinHostPort(ip, "18765"))
	return Target{Subject: tenantID, Upstream: upstream}, nil
}

func (r *DockerRegistry) ensureNetwork(ctx context.Context, networkName string) error {
	if _, err := dockerCommand(ctx, "network", "inspect", networkName); err != nil {
		if _, err := dockerCommand(ctx, "network", "create", networkName); err != nil {
			return fmt.Errorf("create tenant docker network: %w", err)
		}
	}
	if err := refreshTenantNetworkGuard(ctx); err != nil {
		return err
	}
	return nil
}

func refreshTenantNetworkGuard(ctx context.Context) error {
	const guard = "/usr/local/sbin/luna-docker-egress-guard.sh"
	if _, err := os.Stat(guard); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return fmt.Errorf("stat tenant network guard: %w", err)
	}
	cmd := exec.CommandContext(ctx, guard)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("refresh tenant network guard: %w: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (r *DockerRegistry) ensureStorage(tenantID string) error {
	base := filepath.Join(r.cfg.StorageRoot, "tenants", tenantID)
	for _, path := range []string{filepath.Join(base, "workspace"), filepath.Join(base, "state")} {
		if err := os.MkdirAll(path, 0750); err != nil {
			return fmt.Errorf("create tenant storage: %w", err)
		}
	}
	return nil
}

func (r *DockerRegistry) create(ctx context.Context, tenantID, containerName, networkName string) error {
	base := filepath.Join(r.cfg.StorageRoot, "tenants", tenantID)
	args := []string{
		"run", "-d",
		"--init",
		"--name", containerName,
		"--network", networkName,
		"--memory", r.cfg.Memory,
		"--memory-swap", r.cfg.Memory,
		"--cpus", r.cfg.CPUs,
		"--pids-limit", r.cfg.PidsLimit,
		"--restart", "unless-stopped",
		"--security-opt", "no-new-privileges:true",
		"--add-host", "luna-host:host-gateway",
		// These labels are written by the trusted Worker Agent on the host. They are
		// runtime metadata, not identity asserted by code inside the Workspace.
		"--label", "luna-cloud.tenant=" + tenantID,
		"--label", "luna-cloud.workspace=" + tenantID,
		"--label", "luna-cloud.managed-by=worker-agent",
		"-v", filepath.Join(base, "workspace") + ":/workspace",
		"-v", filepath.Join(base, "state") + ":/state",
		r.cfg.Image,
	}
	if _, err := dockerCommand(ctx, args...); err != nil {
		return fmt.Errorf("create tenant worker: %w", err)
	}
	return nil
}

func (r *DockerRegistry) inspect(ctx context.Context, containerName string) (dockerInspect, error) {
	out, err := dockerCommand(ctx, "inspect", containerName)
	if err != nil {
		return dockerInspect{}, err
	}
	var result []dockerInspect
	if err := json.Unmarshal(out, &result); err != nil || len(result) != 1 {
		if err == nil {
			err = errors.New("unexpected docker inspect result")
		}
		return dockerInspect{}, err
	}
	return result[0], nil
}

func networkIP(info dockerInspect, network string) string {
	if n, ok := info.NetworkSettings.Networks[network]; ok {
		return n.IPAddress
	}
	return ""
}

func (r *DockerRegistry) waitReady(ctx context.Context, ip string) error {
	deadline := time.Now().Add(r.cfg.ReadyTimeout)
	client := &http.Client{Timeout: 800 * time.Millisecond}
	endpoint := "http://" + net.JoinHostPort(ip, "18765") + "/healthz"
	for {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err == nil {
			resp, doErr := client.Do(req)
			if doErr == nil {
				resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					return nil
				}
			}
		}
		if time.Now().After(deadline) {
			return errors.New("tenant worker did not become ready")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
}

func (r *DockerRegistry) TenantIDForIP(ctx context.Context, ip string) (string, error) {
	parsed := net.ParseIP(strings.TrimSpace(ip))
	if parsed == nil {
		return "", ErrNotFound
	}
	out, err := dockerCommand(ctx, "ps", "--filter", "label=luna-cloud.tenant", "--format", `{{.Names}} {{.Label "luna-cloud.tenant"}}`)
	if err != nil {
		return "", fmt.Errorf("list tenant workers: %w", err)
	}
	for _, line := range strings.Split(string(out), "\n") {
		fields := strings.Fields(line)
		if len(fields) != 2 || !ValidID(fields[1]) {
			continue
		}
		info, err := r.inspect(ctx, fields[0])
		if err != nil || !info.State.Running {
			continue
		}
		for networkName, network := range info.NetworkSettings.Networks {
			if !strings.HasPrefix(networkName, r.cfg.NetworkPrefix) {
				continue
			}
			candidate := net.ParseIP(strings.TrimSpace(network.IPAddress))
			if candidate != nil && candidate.Equal(parsed) {
				return fields[1], nil
			}
		}
	}
	return "", ErrNotFound
}

func (r *DockerRegistry) RunningTenantIDs(ctx context.Context) ([]string, error) {
	out, err := dockerCommand(ctx, "ps", "--filter", "label=luna-cloud.tenant", "--format", `{{.Label "luna-cloud.tenant"}}`)
	if err != nil {
		return nil, fmt.Errorf("list running tenant workers: %w", err)
	}
	var ids []string
	for _, line := range strings.Split(string(out), "\n") {
		id := strings.TrimSpace(line)
		if id == "" {
			continue
		}
		if !ValidID(id) {
			return nil, fmt.Errorf("unexpected tenant label %q", id)
		}
		ids = append(ids, id)
	}
	return ids, nil
}

func (r *DockerRegistry) StopTenant(ctx context.Context, tenantID string) error {
	if !ValidID(tenantID) {
		return errors.New("invalid tenant id")
	}
	containerName := "luna-" + tenantID
	info, err := r.inspect(ctx, containerName)
	if err != nil {
		if isNoSuchContainer(err) {
			return nil
		}
		return err
	}
	if !info.State.Running {
		return nil
	}
	if _, err := dockerCommand(ctx, "stop", "--time", "10", containerName); err != nil {
		return fmt.Errorf("stop idle tenant worker: %w", err)
	}
	if err := r.resetResourceState(ctx, tenantID); err != nil {
		return fmt.Errorf("reset stopped tenant resources: %w", err)
	}
	return nil
}

func ValidID(value string) bool {
	if len(value) != 24 {
		return false
	}
	for _, ch := range value {
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')) {
			return false
		}
	}
	return true
}

func dockerCommand(ctx context.Context, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "docker", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("docker %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return out, nil
}

func isNoSuchContainer(err error) bool {
	if err == nil {
		return false
	}
	text := strings.ToLower(err.Error())
	return strings.Contains(text, "no such object") || strings.Contains(text, "no such container")
}
