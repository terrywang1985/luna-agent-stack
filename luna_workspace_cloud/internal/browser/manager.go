package browser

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

	"luna-cloud/internal/tenant"
)

type Target struct {
	TenantID string
	Upstream *url.URL
	Headers  map[string]string
}

type Manager interface {
	ResolveTenant(ctx context.Context, tenantID string) (Target, error)
}

type DockerConfig struct {
	Image         string
	NetworkPrefix string
	StorageRoot   string
	Memory        string
	CPUs          string
	PidsLimit     string
	ReadyTimeout  time.Duration
	BrowserUID    int
	BrowserGID    int
}

type DockerManager struct {
	cfg DockerConfig
	mu  sync.Mutex
}

type dockerInspect struct {
	State struct {
		Running bool `json:"Running"`
	} `json:"State"`
	NetworkSettings struct {
		Networks map[string]struct {
			IPAddress string `json:"IPAddress"`
		} `json:"Networks"`
	} `json:"NetworkSettings"`
}

func NewDockerManager(cfg DockerConfig) (*DockerManager, error) {
	if cfg.Image == "" {
		cfg.Image = "luna-browser-worker:latest"
	}
	if cfg.NetworkPrefix == "" {
		cfg.NetworkPrefix = "luna-tenant-"
	}
	if cfg.StorageRoot == "" {
		cfg.StorageRoot = "/mnt/luna-workspaces"
	}
	if cfg.Memory == "" {
		cfg.Memory = "768m"
	}
	if cfg.CPUs == "" {
		cfg.CPUs = "0.75"
	}
	if cfg.PidsLimit == "" {
		cfg.PidsLimit = "256"
	}
	if cfg.ReadyTimeout <= 0 {
		cfg.ReadyTimeout = 20 * time.Second
	}
	if cfg.BrowserUID == 0 {
		cfg.BrowserUID = 1001
	}
	if cfg.BrowserGID == 0 {
		cfg.BrowserGID = 1001
	}
	if !filepath.IsAbs(cfg.StorageRoot) {
		return nil, errors.New("storage root must be absolute")
	}
	return &DockerManager{cfg: cfg}, nil
}

func (m *DockerManager) ResolveTenant(ctx context.Context, tenantID string) (Target, error) {
	if !tenant.ValidID(tenantID) {
		return Target{}, errors.New("invalid tenant id")
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	networkName := m.cfg.NetworkPrefix + tenantID
	containerName := "browser-" + tenantID
	if err := ensureNetwork(ctx, networkName); err != nil {
		return Target{}, err
	}
	profilePath, exchangePath, err := m.ensureStorage(tenantID)
	if err != nil {
		return Target{}, err
	}

	info, err := inspect(ctx, containerName)
	if err != nil {
		if !isNoSuchContainer(err) {
			return Target{}, err
		}
		if err := m.create(ctx, containerName, networkName, profilePath, exchangePath); err != nil {
			return Target{}, err
		}
		info, err = inspect(ctx, containerName)
		if err != nil {
			return Target{}, err
		}
	} else {
		if _, ok := info.NetworkSettings.Networks[networkName]; !ok {
			if _, err := dockerCommand(ctx, "network", "connect", networkName, containerName); err != nil {
				return Target{}, fmt.Errorf("connect browser worker to tenant network: %w", err)
			}
			info, err = inspect(ctx, containerName)
			if err != nil {
				return Target{}, err
			}
		}
		if !info.State.Running {
			if _, err := dockerCommand(ctx, "start", containerName); err != nil {
				return Target{}, fmt.Errorf("start browser worker: %w", err)
			}
			info, err = inspect(ctx, containerName)
			if err != nil {
				return Target{}, err
			}
		}
	}

	ip := networkIP(info, networkName)
	if ip == "" {
		return Target{}, errors.New("browser worker has no tenant network ip")
	}
	if err := m.waitReady(ctx, ip); err != nil {
		return Target{}, err
	}
	upstream, _ := url.Parse("http://" + net.JoinHostPort(ip, "3000"))
	return Target{TenantID: tenantID, Upstream: upstream}, nil
}

func (m *DockerManager) ensureStorage(tenantID string) (string, string, error) {
	base := filepath.Join(m.cfg.StorageRoot, "tenants", tenantID)
	profile := filepath.Join(base, "browser-profile")
	exchange := filepath.Join(base, "workspace", "browser")
	for _, item := range []string{profile, exchange, filepath.Join(exchange, "downloads")} {
		if err := os.MkdirAll(item, 0770); err != nil {
			return "", "", fmt.Errorf("create browser storage: %w", err)
		}
		if err := os.Chown(item, m.cfg.BrowserUID, m.cfg.BrowserGID); err != nil {
			return "", "", fmt.Errorf("set browser storage ownership: %w", err)
		}
		if err := os.Chmod(item, 0770); err != nil {
			return "", "", fmt.Errorf("set browser storage mode: %w", err)
		}
	}
	return profile, exchange, nil
}

func (m *DockerManager) create(ctx context.Context, containerName, networkName, profilePath, exchangePath string) error {
	args := []string{
		"run", "-d",
		"--name", containerName,
		"--network", networkName,
		"--memory", m.cfg.Memory,
		"--cpus", m.cfg.CPUs,
		"--pids-limit", m.cfg.PidsLimit,
		"--shm-size", "256m",
		"--restart", "no",
		"--security-opt", "no-new-privileges:true",
		"--cap-drop", "ALL",
		"--label", "luna-cloud.browser-tenant=" + strings.TrimPrefix(containerName, "browser-"),
		"-v", profilePath + ":/profile",
		"-v", exchangePath + ":/workspace",
		m.cfg.Image,
	}
	if _, err := dockerCommand(ctx, args...); err != nil {
		return fmt.Errorf("create browser worker: %w", err)
	}
	return nil
}

func (m *DockerManager) waitReady(ctx context.Context, ip string) error {
	deadline := time.Now().Add(m.cfg.ReadyTimeout)
	client := &http.Client{Timeout: 800 * time.Millisecond}
	endpoint := "http://" + net.JoinHostPort(ip, "3000") + "/healthz"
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
			return errors.New("browser worker did not become ready")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func ensureNetwork(ctx context.Context, name string) error {
	if _, err := dockerCommand(ctx, "network", "inspect", name); err != nil {
		if _, err := dockerCommand(ctx, "network", "create", name); err != nil {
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

func inspect(ctx context.Context, containerName string) (dockerInspect, error) {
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
