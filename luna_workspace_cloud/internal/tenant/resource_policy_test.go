package tenant

import (
	"testing"
	"time"
)

func TestDesiredResourceTier(t *testing.T) {
	r := &DockerRegistry{cfg: DockerConfig{ActiveIdleTimeout: 15 * time.Minute}}
	now := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)

	tests := []struct {
		name  string
		state resourceState
		want  resourceTier
	}{
		{name: "idle is base", state: resourceState{}, want: resourceTierBase},
		{name: "active lease", state: resourceState{activeLeases: 1}, want: resourceTierActive},
		{name: "recent activity", state: resourceState{lastActivity: now.Add(-5 * time.Minute)}, want: resourceTierActive},
		{name: "expired activity", state: resourceState{lastActivity: now.Add(-16 * time.Minute)}, want: resourceTierBase},
		{name: "burst lease", state: resourceState{activeLeases: 1, burstLeases: 1}, want: resourceTierBurst},
		{name: "burst cooldown", state: resourceState{lastActivity: now, burstUntil: now.Add(time.Minute)}, want: resourceTierBurst},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := r.desiredResourceTier(&tt.state, now); got != tt.want {
				t.Fatalf("desiredResourceTier() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestResourceTierForMemoryLimit(t *testing.T) {
	const (
		base   = int64(512 << 20)
		active = int64(1 << 30)
		burst  = int64(1536 << 20)
	)
	tests := []struct {
		name   string
		memory int64
		want   resourceTier
	}{
		{name: "base", memory: base, want: resourceTierBase},
		{name: "active", memory: active, want: resourceTierActive},
		{name: "between active and burst", memory: 1280 << 20, want: resourceTierActive},
		{name: "burst", memory: burst, want: resourceTierBurst},
		{name: "above burst", memory: 2 << 30, want: resourceTierBurst},
		{name: "unlimited", memory: 0, want: resourceTierBurst},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := resourceTierForMemoryLimit(tt.memory, base, active, burst); got != tt.want {
				t.Fatalf("resourceTierForMemoryLimit() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestParseDockerMemory(t *testing.T) {
	tests := map[string]int64{
		"512m":  512 << 20,
		"1g":    1 << 30,
		"1536m": 1536 << 20,
		"2GB":   2 << 30,
		"1024k": 1024 << 10,
	}
	for input, want := range tests {
		got, err := parseDockerMemory(input)
		if err != nil {
			t.Fatalf("parseDockerMemory(%q): %v", input, err)
		}
		if got != want {
			t.Fatalf("parseDockerMemory(%q) = %d, want %d", input, got, want)
		}
	}
}
