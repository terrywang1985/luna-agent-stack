package preview

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
	"unicode"

	mysqlDriver "github.com/go-sql-driver/mysql"
)

var (
	ErrInvalidPort = errors.New("preview port is not allowed")
	ErrInvalidSlug = errors.New("preview name is invalid")
	ErrSlugTaken   = errors.New("preview name is already in use")
	ErrSlotLimit   = errors.New("preview slot limit reached")
	ErrNotFound    = errors.New("preview route not found")
)

const maxSlugLength = 40

var reservedSlugs = map[string]struct{}{
	"admin": {}, "api": {}, "app": {}, "assets": {}, "auth": {}, "billing": {},
	"dashboard": {}, "docs": {}, "ftp": {}, "health": {}, "healthz": {}, "help": {},
	"login": {}, "logout": {}, "mail": {}, "mcp": {}, "oauth": {}, "preview": {},
	"root": {}, "smtp": {}, "static": {}, "status": {}, "support": {}, "system": {},
	"www": {}, "workspace": {},
}

type Route struct {
	ID           string
	Slug         string
	UserID       uint64
	TenantID     string
	InternalPort int
	Status       string
}

func ValidPort(port int) bool {
	if port < 1024 || port > 65535 {
		return false
	}
	switch port {
	case 18765, 18880, 18881, 18882, 18883, 18884, 2375, 2376, 3306, 3307, 5432, 6379:
		return false
	default:
		return true
	}
}

func ValidID(id string) bool {
	if len(id) != 25 || id[0] != 'p' {
		return false
	}
	for _, ch := range id[1:] {
		if (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') {
			continue
		}
		return false
	}
	return true
}

func ValidSlugSyntax(slug string) bool {
	if len(slug) < 3 || len(slug) > maxSlugLength || slug[0] == '-' || slug[len(slug)-1] == '-' {
		return false
	}
	for _, ch := range slug {
		if (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-' {
			continue
		}
		return false
	}
	return true
}

func NormalizeSlug(input string) (string, error) {
	input = strings.ToLower(strings.TrimSpace(input))
	if input == "" {
		return "", ErrInvalidSlug
	}
	var b strings.Builder
	pendingDash := false
	for _, ch := range input {
		if (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') {
			if pendingDash && b.Len() > 0 {
				b.WriteByte('-')
			}
			pendingDash = false
			b.WriteRune(ch)
			continue
		}
		if ch == '-' || ch == '_' || unicode.IsSpace(ch) {
			pendingDash = b.Len() > 0
			continue
		}
		pendingDash = b.Len() > 0
	}
	slug := strings.Trim(b.String(), "-")
	if !ValidSlugSyntax(slug) || ValidID(slug) {
		return "", ErrInvalidSlug
	}
	if _, reserved := reservedSlugs[slug]; reserved {
		return "", ErrInvalidSlug
	}
	return slug, nil
}

func ValidRouteKey(key string) bool {
	return ValidID(key) || ValidSlugSyntax(key)
}

func Create(ctx context.Context, db *sql.DB, userID uint64, tenantID string, port, slotLimit int, desiredSlug string) (Route, error) {
	if db == nil || userID == 0 || strings.TrimSpace(tenantID) == "" {
		return Route{}, errors.New("preview account is not configured")
	}
	if !ValidPort(port) {
		return Route{}, ErrInvalidPort
	}

	var existing Route
	err := db.QueryRowContext(ctx, `SELECT id,COALESCE(slug,''),user_id,tenant_id,internal_port,status FROM preview_routes WHERE tenant_id=? AND internal_port=? LIMIT 1`, tenantID, port).Scan(&existing.ID, &existing.Slug, &existing.UserID, &existing.TenantID, &existing.InternalPort, &existing.Status)
	if err == nil {
		if existing.UserID != userID {
			return Route{}, ErrNotFound
		}
		if existing.Status != "active" {
			if _, err := db.ExecContext(ctx, `UPDATE preview_routes SET status='active',updated_at=NOW(6) WHERE id=? AND user_id=?`, existing.ID, userID); err != nil {
				return Route{}, err
			}
			existing.Status = "active"
		}
		if existing.Slug == "" {
			slug, slugErr := chooseCreateSlug(ctx, db, desiredSlug, existing.ID)
			if slugErr != nil {
				return Route{}, slugErr
			}
			if _, err := db.ExecContext(ctx, `UPDATE preview_routes SET slug=?,updated_at=NOW(6) WHERE id=? AND user_id=?`, slug, existing.ID, userID); err != nil {
				return Route{}, err
			}
			existing.Slug = slug
		}
		return existing, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Route{}, fmt.Errorf("query existing preview: %w", err)
	}

	var active int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM preview_routes WHERE user_id=? AND status='active'`, userID).Scan(&active); err != nil {
		return Route{}, fmt.Errorf("count preview routes: %w", err)
	}
	if slotLimit <= 0 || active >= slotLimit {
		return Route{}, ErrSlotLimit
	}

	id, err := newID()
	if err != nil {
		return Route{}, err
	}
	slug, err := chooseCreateSlug(ctx, db, desiredSlug, id)
	if err != nil {
		return Route{}, err
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO preview_routes (id,slug,user_id,tenant_id,internal_port,status) VALUES (?,?,?,?,?,'active')`, id, slug, userID, tenantID, port); err != nil {
		if isDuplicateKey(err) {
			return Route{}, ErrSlugTaken
		}
		return Route{}, fmt.Errorf("create preview route: %w", err)
	}
	return Route{ID: id, Slug: slug, UserID: userID, TenantID: tenantID, InternalPort: port, Status: "active"}, nil
}

func SetSlug(ctx context.Context, db *sql.DB, userID uint64, id, desiredSlug string) (Route, error) {
	slug, err := NormalizeSlug(desiredSlug)
	if err != nil {
		return Route{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Route{}, err
	}
	defer tx.Rollback()

	var route Route
	if err := tx.QueryRowContext(ctx, `SELECT id,COALESCE(slug,''),user_id,tenant_id,internal_port,status FROM preview_routes WHERE id=? AND user_id=? LIMIT 1 FOR UPDATE`, id, userID).Scan(&route.ID, &route.Slug, &route.UserID, &route.TenantID, &route.InternalPort, &route.Status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Route{}, ErrNotFound
		}
		return Route{}, err
	}
	if route.Slug == slug {
		if err := tx.Commit(); err != nil {
			return Route{}, err
		}
		return route, nil
	}
	available, err := slugAvailable(ctx, tx, slug, id)
	if err != nil {
		return Route{}, err
	}
	if !available {
		return Route{}, ErrSlugTaken
	}
	if route.Slug != "" {
		if _, err := tx.ExecContext(ctx, `INSERT INTO preview_slug_aliases (slug,preview_id) VALUES (?,?) ON DUPLICATE KEY UPDATE preview_id=preview_id`, route.Slug, route.ID); err != nil {
			return Route{}, err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE preview_routes SET slug=?,updated_at=NOW(6) WHERE id=? AND user_id=?`, slug, id, userID); err != nil {
		if isDuplicateKey(err) {
			return Route{}, ErrSlugTaken
		}
		return Route{}, err
	}
	if err := tx.Commit(); err != nil {
		return Route{}, err
	}
	route.Slug = slug
	return route, nil
}

func Disable(ctx context.Context, db *sql.DB, userID uint64, id string) error {
	result, err := db.ExecContext(ctx, `UPDATE preview_routes SET status='disabled',updated_at=NOW(6) WHERE id=? AND user_id=? AND status='active'`, id, userID)
	if err != nil {
		return err
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rows != 1 {
		return ErrNotFound
	}
	return nil
}

func ListForUser(ctx context.Context, db *sql.DB, userID uint64) ([]Route, error) {
	rows, err := db.QueryContext(ctx, `SELECT pr.id,COALESCE(pr.slug,''),pr.user_id,pr.tenant_id,pr.internal_port,pr.status FROM preview_routes pr JOIN tenants t ON t.id=pr.tenant_id WHERE pr.user_id=? AND pr.status='active' ORDER BY pr.created_at`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []Route
	for rows.Next() {
		var route Route
		if err := rows.Scan(&route.ID, &route.Slug, &route.UserID, &route.TenantID, &route.InternalPort, &route.Status); err != nil {
			return nil, err
		}
		result = append(result, route)
	}
	return result, rows.Err()
}

func Lookup(ctx context.Context, db *sql.DB, key string) (Route, error) {
	if !ValidRouteKey(key) {
		return Route{}, ErrNotFound
	}
	var route Route
	err := db.QueryRowContext(ctx, `
SELECT pr.id,COALESCE(pr.slug,''),pr.user_id,pr.tenant_id,pr.internal_port,pr.status
FROM preview_routes pr
JOIN tenants t ON t.id=pr.tenant_id AND t.status='ready'
JOIN users u ON u.id=pr.user_id AND u.status='active'
LEFT JOIN preview_slug_aliases pa ON pa.preview_id=pr.id AND pa.slug=?
WHERE (pr.id=? OR pr.slug=? OR pa.slug=?) AND pr.status='active' AND t.user_id=pr.user_id
LIMIT 1`, key, key, key, key).Scan(&route.ID, &route.Slug, &route.UserID, &route.TenantID, &route.InternalPort, &route.Status)
	if errors.Is(err, sql.ErrNoRows) {
		return Route{}, ErrNotFound
	}
	if err != nil {
		return Route{}, err
	}
	if !ValidPort(route.InternalPort) {
		return Route{}, ErrInvalidPort
	}
	return route, nil
}

func Touch(ctx context.Context, db *sql.DB, route Route) {
	_, _ = db.ExecContext(ctx, `UPDATE preview_routes SET last_access_at=NOW(6),updated_at=updated_at WHERE id=?`, route.ID)
	_, _ = db.ExecContext(ctx, `UPDATE tenants SET last_active_at=NOW(6),last_luna_active_at=NOW(6) WHERE id=?`, route.TenantID)
}

func PublicURL(baseDomain, key string) string {
	baseDomain = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(baseDomain, "https://"), "http://"))
	baseDomain = strings.Trim(baseDomain, "/")
	if baseDomain == "" || key == "" {
		return ""
	}
	return "https://" + key + "." + baseDomain
}

func PathURL(origin, id string) string {
	origin = strings.TrimRight(strings.TrimSpace(origin), "/")
	if origin == "" || id == "" {
		return ""
	}
	return origin + "/p/" + id + "/"
}

func WorkerPreviewURL(agentURL, tenantID string, port int) (*url.URL, error) {
	if !ValidPort(port) {
		return nil, ErrInvalidPort
	}
	base, err := url.Parse(strings.TrimRight(agentURL, "/"))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Host == "" {
		return nil, errors.New("invalid worker agent url")
	}
	base.Path = strings.TrimRight(base.Path, "/") + "/v1/tenants/" + tenantID + "/preview/" + strconv.Itoa(port)
	base.RawQuery = ""
	base.Fragment = ""
	return base, nil
}

func AppUpstream(mcpURL *url.URL, port int) (*url.URL, error) {
	if mcpURL == nil || !ValidPort(port) {
		return nil, ErrInvalidPort
	}
	host := mcpURL.Hostname()
	if host == "" || net.ParseIP(host) == nil {
		return nil, errors.New("tenant upstream must be an IP address")
	}
	copyURL := *mcpURL
	copyURL.Host = net.JoinHostPort(host, strconv.Itoa(port))
	copyURL.Path = ""
	copyURL.RawPath = ""
	copyURL.RawQuery = ""
	copyURL.Fragment = ""
	return &copyURL, nil
}

func chooseCreateSlug(ctx context.Context, db *sql.DB, desiredSlug, id string) (string, error) {
	var base string
	var err error
	if strings.TrimSpace(desiredSlug) == "" {
		base = "site-" + id[1:7]
	} else {
		base, err = NormalizeSlug(desiredSlug)
		if err != nil {
			return "", err
		}
	}
	available, err := slugAvailable(ctx, db, base, "")
	if err != nil {
		return "", err
	}
	if available {
		return base, nil
	}
	suffix := "-" + id[1:5]
	maxBase := maxSlugLength - len(suffix)
	if len(base) > maxBase {
		base = strings.TrimRight(base[:maxBase], "-")
	}
	candidate := base + suffix
	available, err = slugAvailable(ctx, db, candidate, "")
	if err != nil {
		return "", err
	}
	if !available {
		return "", ErrSlugTaken
	}
	return candidate, nil
}

type queryRower interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func slugAvailable(ctx context.Context, q queryRower, slug, excludeID string) (bool, error) {
	var found string
	query := `SELECT slug FROM (`
	args := []any{}
	if excludeID == "" {
		query += `SELECT slug FROM preview_routes WHERE slug=? UNION ALL SELECT slug FROM preview_slug_aliases WHERE slug=?`
		args = append(args, slug, slug)
	} else {
		query += `SELECT slug FROM preview_routes WHERE slug=? AND id<>? UNION ALL SELECT slug FROM preview_slug_aliases WHERE slug=? AND preview_id<>?`
		args = append(args, slug, excludeID, slug, excludeID)
	}
	query += `) reserved_slugs LIMIT 1`
	err := q.QueryRowContext(ctx, query, args...).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	return false, nil
}

func isDuplicateKey(err error) bool {
	var mysqlErr *mysqlDriver.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == 1062
}

func newID() (string, error) {
	var raw [12]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	return "p" + hex.EncodeToString(raw[:]), nil
}
