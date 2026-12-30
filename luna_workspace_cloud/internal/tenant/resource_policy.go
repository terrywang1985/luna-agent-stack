package tenant

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"time"
)

type ResourceActivity int

const (
	ResourceActivityNone ResourceActivity = iota
	ResourceActivityActive
	ResourceActivityBurst
)

type resourceTier int

const (
	resourceTierBase resourceTier = iota
	resourceTierActive
	resourceTierBurst
)

type resourceState struct {
	activeLeases int
	burstLeases  int
	lastActivity time.Time
	burstUntil   time.Time
	applied      resourceTier
	initialized  bool
	timer        *time.Timer
}

// AcquireActivity raises the host-controlled cgroup limit before an operation
// reaches the untrusted Workspace. The returned release function must be
// called when the proxied operation finishes, so a long build keeps burst
// memory for the entire request rather than losing it to a fixed timer.
func (r *DockerRegistry) AcquireActivity(ctx context.Context, tenantID string, activity ResourceActivity) (func(), error) {
	if activity == ResourceActivityNone {
		return func() {}, nil
	}
	if !ValidID(tenantID) {
		return nil, fmt.Errorf("invalid tenant id")
	}

	r.resourceMu.Lock()
	state := r.resourceStates[tenantID]
	if state == nil {
		state = &resourceState{}
		r.resourceStates[tenantID] = state
	}
	now := time.Now()
	state.activeLeases++
	if activity == ResourceActivityBurst {
		state.burstLeases++
	}
	state.lastActivity = now
	desired := r.desiredResourceTier(state, now)
	if !state.initialized {
		if err := r.initializeResourceTierLocked(ctx, tenantID, state); err != nil {
			state.activeLeases--
			if activity == ResourceActivityBurst {
				state.burstLeases--
			}
			r.resourceMu.Unlock()
			return nil, err
		}
	}
	// Request admission may raise the resource ceiling, but it must never
	// lower a healthy Workspace before proxying the request. A downscale can
	// fail while the process is still using memory from a previous burst; that
	// is a housekeeping concern and must not turn an otherwise healthy MCP
	// call into HTTP 503. releaseActivity/transitionResourceState own downscales.
	if desired > state.applied {
		if err := r.applyResourceTierLocked(ctx, tenantID, state, desired); err != nil {
			state.activeLeases--
			if activity == ResourceActivityBurst {
				state.burstLeases--
			}
			r.resourceMu.Unlock()
			return nil, err
		}
	}
	r.scheduleResourceTransitionLocked(tenantID, state, now)
	r.resourceMu.Unlock()

	var once sync.Once
	return func() {
		once.Do(func() { r.releaseActivity(tenantID, activity) })
	}, nil
}

func (r *DockerRegistry) releaseActivity(tenantID string, activity ResourceActivity) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.resourceMu.Lock()
	defer r.resourceMu.Unlock()
	state := r.resourceStates[tenantID]
	if state == nil {
		return
	}
	if state.activeLeases > 0 {
		state.activeLeases--
	}
	if activity == ResourceActivityBurst && state.burstLeases > 0 {
		state.burstLeases--
	}
	now := time.Now()
	state.lastActivity = now
	if activity == ResourceActivityBurst {
		state.burstUntil = now.Add(r.cfg.BurstCooldown)
	}
	desired := r.desiredResourceTier(state, now)
	if err := r.applyResourceTierLocked(ctx, tenantID, state, desired); err != nil {
		log.Printf("workspace resource transition failed tenant=%s tier=%s error=%v", tenantID, r.resourceTierName(desired), err)
	}
	r.scheduleResourceTransitionLocked(tenantID, state, now)
}

func (r *DockerRegistry) desiredResourceTier(state *resourceState, now time.Time) resourceTier {
	if state.burstLeases > 0 || now.Before(state.burstUntil) {
		return resourceTierBurst
	}
	if state.activeLeases > 0 || now.Before(state.lastActivity.Add(r.cfg.ActiveIdleTimeout)) {
		return resourceTierActive
	}
	return resourceTierBase
}

func (r *DockerRegistry) scheduleResourceTransitionLocked(tenantID string, state *resourceState, now time.Time) {
	if state.timer != nil {
		state.timer.Stop()
		state.timer = nil
	}
	var next time.Time
	if state.burstLeases == 0 && now.Before(state.burstUntil) {
		next = state.burstUntil
	} else if state.activeLeases == 0 {
		activeUntil := state.lastActivity.Add(r.cfg.ActiveIdleTimeout)
		if now.Before(activeUntil) {
			next = activeUntil
		}
	}
	if next.IsZero() {
		return
	}
	delay := time.Until(next)
	if delay < time.Millisecond {
		delay = time.Millisecond
	}
	state.timer = time.AfterFunc(delay, func() { r.transitionResourceState(tenantID) })
}

func (r *DockerRegistry) transitionResourceState(tenantID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	r.resourceMu.Lock()
	defer r.resourceMu.Unlock()
	state := r.resourceStates[tenantID]
	if state == nil {
		return
	}
	now := time.Now()
	desired := r.desiredResourceTier(state, now)
	if err := r.applyResourceTierLocked(ctx, tenantID, state, desired); err != nil {
		log.Printf("workspace resource timer failed tenant=%s tier=%s error=%v", tenantID, r.resourceTierName(desired), err)
		state.timer = time.AfterFunc(30*time.Second, func() { r.transitionResourceState(tenantID) })
		return
	}
	r.scheduleResourceTransitionLocked(tenantID, state, now)
}

func (r *DockerRegistry) applyResourceTierLocked(ctx context.Context, tenantID string, state *resourceState, tier resourceTier) error {
	if state.initialized && state.applied == tier {
		return nil
	}
	memory := r.resourceMemory(tier)
	containerName := "luna-" + tenantID
	if _, err := dockerCommand(ctx, "update", "--memory", memory, "--memory-swap", memory, containerName); err != nil {
		return fmt.Errorf("set workspace memory tier %s (%s): %w", r.resourceTierName(tier), memory, err)
	}
	state.applied = tier
	state.initialized = true
	return nil
}

func (r *DockerRegistry) initializeResourceTierLocked(ctx context.Context, tenantID string, state *resourceState) error {
	info, err := r.inspect(ctx, "luna-"+tenantID)
	if err != nil {
		return fmt.Errorf("inspect workspace resource tier: %w", err)
	}
	base, err := parseDockerMemory(r.cfg.Memory)
	if err != nil {
		return fmt.Errorf("parse base workspace memory %q: %w", r.cfg.Memory, err)
	}
	active, err := parseDockerMemory(r.cfg.ActiveMemory)
	if err != nil {
		return fmt.Errorf("parse active workspace memory %q: %w", r.cfg.ActiveMemory, err)
	}
	burst, err := parseDockerMemory(r.cfg.BurstMemory)
	if err != nil {
		return fmt.Errorf("parse burst workspace memory %q: %w", r.cfg.BurstMemory, err)
	}
	if base > active || active > burst {
		return fmt.Errorf("workspace memory tiers must be monotonic: base=%s active=%s burst=%s", r.cfg.Memory, r.cfg.ActiveMemory, r.cfg.BurstMemory)
	}
	state.applied = resourceTierForMemoryLimit(info.HostConfig.Memory, base, active, burst)
	state.initialized = true
	return nil
}

func resourceTierForMemoryLimit(memory, base, active, burst int64) resourceTier {
	// Docker reports 0 for an unlimited memory ceiling, which is at least as
	// permissive as our burst tier.
	if memory == 0 || memory >= burst {
		return resourceTierBurst
	}
	if memory >= active {
		return resourceTierActive
	}
	return resourceTierBase
}

func parseDockerMemory(value string) (int64, error) {
	s := strings.TrimSpace(strings.ToLower(value))
	if s == "" {
		return 0, fmt.Errorf("empty memory value")
	}
	multiplier := int64(1)
	suffixes := []struct {
		suffix string
		value  int64
	}{
		{"gib", 1 << 30}, {"gb", 1 << 30}, {"g", 1 << 30},
		{"mib", 1 << 20}, {"mb", 1 << 20}, {"m", 1 << 20},
		{"kib", 1 << 10}, {"kb", 1 << 10}, {"k", 1 << 10},
		{"b", 1},
	}
	for _, item := range suffixes {
		if strings.HasSuffix(s, item.suffix) {
			multiplier = item.value
			s = strings.TrimSpace(strings.TrimSuffix(s, item.suffix))
			break
		}
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 {
		if err == nil {
			err = fmt.Errorf("memory must be positive")
		}
		return 0, err
	}
	if n > (1<<63-1)/multiplier {
		return 0, fmt.Errorf("memory value overflows int64")
	}
	return n * multiplier, nil
}

func (r *DockerRegistry) resetResourceState(ctx context.Context, tenantID string) error {
	r.resourceMu.Lock()
	state := r.resourceStates[tenantID]
	if state != nil && state.timer != nil {
		state.timer.Stop()
	}
	delete(r.resourceStates, tenantID)
	r.resourceMu.Unlock()

	containerName := "luna-" + tenantID
	if _, err := dockerCommand(ctx, "update", "--memory", r.cfg.Memory, "--memory-swap", r.cfg.Memory, containerName); err != nil {
		return err
	}
	return nil
}

func (r *DockerRegistry) resourceMemory(tier resourceTier) string {
	switch tier {
	case resourceTierBurst:
		return r.cfg.BurstMemory
	case resourceTierActive:
		return r.cfg.ActiveMemory
	default:
		return r.cfg.Memory
	}
}

func (r *DockerRegistry) resourceTierName(tier resourceTier) string {
	switch tier {
	case resourceTierBurst:
		return "burst"
	case resourceTierActive:
		return "active"
	default:
		return "base"
	}
}
