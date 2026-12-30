package preview

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

type Manager interface {
	Create(ctx context.Context, userID uint64, tenantID string, slotLimit, port int, name string) (Route, error)
	List(ctx context.Context, userID uint64) ([]Route, error)
	Rename(ctx context.Context, userID uint64, previewID, name string) (Route, error)
	Close(ctx context.Context, userID uint64, previewID string) error
	URL(route Route) string
}

type SQLManager struct {
	db         *sql.DB
	baseDomain string
}

func NewSQLManager(dsn, baseDomain string) (*SQLManager, error) {
	if strings.TrimSpace(dsn) == "" {
		return nil, errors.New("preview database dsn is required")
	}
	baseDomain = strings.ToLower(strings.Trim(strings.TrimSpace(baseDomain), "."))
	if baseDomain == "" {
		return nil, errors.New("preview base domain is required")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(5 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &SQLManager{db: db, baseDomain: baseDomain}, nil
}

func (m *SQLManager) Create(ctx context.Context, userID uint64, tenantID string, slotLimit, port int, name string) (Route, error) {
	if m == nil || m.db == nil {
		return Route{}, errors.New("preview manager is unavailable")
	}
	return Create(ctx, m.db, userID, tenantID, port, slotLimit, name)
}

func (m *SQLManager) List(ctx context.Context, userID uint64) ([]Route, error) {
	if m == nil || m.db == nil {
		return nil, errors.New("preview manager is unavailable")
	}
	return ListForUser(ctx, m.db, userID)
}

func (m *SQLManager) Rename(ctx context.Context, userID uint64, previewID, name string) (Route, error) {
	if m == nil || m.db == nil {
		return Route{}, errors.New("preview manager is unavailable")
	}
	return SetSlug(ctx, m.db, userID, previewID, name)
}

func (m *SQLManager) Close(ctx context.Context, userID uint64, previewID string) error {
	if m == nil || m.db == nil {
		return errors.New("preview manager is unavailable")
	}
	return Disable(ctx, m.db, userID, previewID)
}

func (m *SQLManager) URL(route Route) string {
	if m == nil {
		return ""
	}
	key := route.Slug
	if key == "" {
		key = route.ID
	}
	return PublicURL(m.baseDomain, key)
}
