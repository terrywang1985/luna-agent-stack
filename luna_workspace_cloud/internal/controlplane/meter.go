package controlplane

import (
	"context"
	"errors"
	"time"
)

var ErrInsufficientCredits = errors.New("insufficient credits")

type Usage struct {
	ResourceType string
	Quantity     float64
	Unit         string
	Credits      int64
}

type Meter interface {
	Consume(ctx context.Context, account Account, usage Usage) error
}

type LunaIdlePolicy interface {
	ShouldStopLuna(ctx context.Context, tenantID string, cutoff time.Time) (bool, error)
}
