package controlplane

import (
	"context"
	"errors"
	"time"
)

var ErrNoWorkerAvailable = errors.New("no compatible worker available")

type WorkerHeartbeat struct {
	ID                string
	AgentURL          string
	StoragePool       string
	CPUCores          float64
	MemoryTotalBytes  uint64
	MemoryUsedBytes   uint64
	StorageTotalBytes uint64
	StorageUsedBytes  uint64
	RunningLuna       uint64
	RunningBrowser    uint64
	Version           string
}

type WorkerHost struct {
	ID                string
	AgentURL          string
	Status            string
	StoragePool       string
	CPUCores          float64
	MemoryTotalBytes  uint64
	MemoryUsedBytes   uint64
	StorageTotalBytes uint64
	StorageUsedBytes  uint64
	RunningLuna       uint64
	RunningBrowser    uint64
	Version           string
	LastHeartbeatAt   time.Time
}

type WorkerDirectory interface {
	UpsertWorkerHeartbeat(ctx context.Context, heartbeat WorkerHeartbeat) error
	AssignWorker(ctx context.Context, tenantID string, heartbeatTTL time.Duration) (WorkerHost, error)
	WorkerForTenant(ctx context.Context, tenantID string, heartbeatTTL time.Duration) (WorkerHost, error)
	ListWorkers(ctx context.Context) ([]WorkerHost, error)
}
