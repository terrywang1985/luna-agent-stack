package controlplane

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"luna-cloud/internal/auth"
	"luna-cloud/internal/tenant"

	_ "github.com/go-sql-driver/mysql"
)

type MySQLOptions struct {
	AutoProvision      bool
	SignupCredits      int64
	MaxUsers           int64
	DefaultStoragePool string
	StorageRoot        string
}

type MySQLAuthorizer struct {
	db      *sql.DB
	options MySQLOptions
}

func NewMySQLAuthorizer(dsn string) (*MySQLAuthorizer, error) {
	return NewMySQLAuthorizerWithOptions(dsn, MySQLOptions{})
}

func NewMySQLAuthorizerWithOptions(dsn string, options MySQLOptions) (*MySQLAuthorizer, error) {
	if strings.TrimSpace(dsn) == "" {
		return nil, errors.New("control plane DSN is required")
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
		return nil, fmt.Errorf("connect control plane database: %w", err)
	}
	if options.DefaultStoragePool == "" {
		options.DefaultStoragePool = "local-worker-01"
	}
	if options.StorageRoot == "" {
		options.StorageRoot = "/mnt/luna-workspaces"
	}
	return &MySQLAuthorizer{db: db, options: options}, nil
}

func (a *MySQLAuthorizer) Authorize(ctx context.Context, identity auth.Identity) (Account, error) {
	if a == nil || a.db == nil {
		return Account{}, errors.New("control plane database is not configured")
	}
	if identity.UserID != 0 {
		return a.authorizeUserID(ctx, identity.UserID)
	}
	if strings.TrimSpace(identity.Issuer) == "" || strings.TrimSpace(identity.Subject) == "" {
		return Account{}, ErrAccountNotActive
	}

	// Luna user_id is the durable account identity. External issuer+subject
	// values are login methods attached through identities and may change or
	// grow over time without changing the user's tenant/workspace.
	var mappedUserID uint64
	err := a.db.QueryRowContext(ctx, `SELECT user_id FROM identities WHERE issuer=? AND subject=? LIMIT 1`, identity.Issuer, identity.Subject).Scan(&mappedUserID)
	if err == nil {
		account, authErr := a.authorizeUserID(ctx, mappedUserID)
		if errors.Is(authErr, ErrAccountNotActive) && a.options.AutoProvision {
			var status string
			if statusErr := a.db.QueryRowContext(ctx, `SELECT status FROM users WHERE id=?`, mappedUserID).Scan(&status); statusErr == nil && status == "pending" {
				if _, activateErr := a.activatePendingOpenBeta(ctx, mappedUserID); activateErr != nil {
					return Account{}, activateErr
				}
				return a.authorizeUserID(ctx, mappedUserID)
			}
		}
		return account, authErr
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Account{}, fmt.Errorf("query Luna identity: %w", err)
	}

	tenantID := tenant.IDForIdentity(identity.Key())
	var (
		userID             uint64
		storedIssuer       string
		storedSubject      string
		userStatus         string
		isAdmin            bool
		tenantStatus       string
		plan               string
		credits            int64
		lunaToolCredits    int64
		browserToolCredits int64
		browserEnabled     bool
		previewSlots       int
	)

	err = a.db.QueryRowContext(ctx, `
SELECT
    u.id,
    u.issuer,
    u.subject,
    u.status,
    u.is_admin,
    t.status,
    COALESCE(p.code, ''),
    COALESCE(cb.balance, 0),
    COALESCE(p.luna_tool_credits, 1),
    COALESCE(p.browser_tool_credits, 2),
    COALESCE(p.browser_enabled, TRUE),
    COALESCE(p.preview_slots, 1)
FROM tenants t
JOIN users u ON u.id = t.user_id
LEFT JOIN plans p ON p.id = t.plan_id
LEFT JOIN credit_balances cb ON cb.user_id = u.id
WHERE t.id = ?
LIMIT 1`, tenantID).Scan(
		&userID,
		&storedIssuer,
		&storedSubject,
		&userStatus,
		&isAdmin,
		&tenantStatus,
		&plan,
		&credits,
		&lunaToolCredits,
		&browserToolCredits,
		&browserEnabled,
		&previewSlots,
	)
	if errors.Is(err, sql.ErrNoRows) {
		if a.options.AutoProvision {
			return a.autoProvisionAccount(ctx, identity, tenantID)
		}
		return Account{}, ErrAccountNotActive
	}
	if err != nil {
		return Account{}, fmt.Errorf("query control plane account: %w", err)
	}

	// A tenant can be seeded before we know the real OIDC subject. The first
	// authenticated request whose derived tenant id matches claims that
	// bootstrap row. After that, issuer+subject must match exactly.
	if storedIssuer == "bootstrap" && storedSubject == tenantID {
		result, updateErr := a.db.ExecContext(ctx, `
UPDATE users
SET issuer = ?, subject = ?, last_login_at = NOW(6)
WHERE id = ? AND issuer = 'bootstrap' AND subject = ?`, identity.Issuer, identity.Subject, userID, tenantID)
		if updateErr != nil {
			return Account{}, fmt.Errorf("claim bootstrap account: %w", updateErr)
		}
		if rows, rowsErr := result.RowsAffected(); rowsErr != nil || rows != 1 {
			if rowsErr != nil {
				return Account{}, fmt.Errorf("claim bootstrap account: %w", rowsErr)
			}
			return Account{}, errors.New("bootstrap account was claimed concurrently")
		}
	} else if storedIssuer != identity.Issuer || storedSubject != identity.Subject {
		return Account{}, ErrAccountNotActive
	} else {
		_, _ = a.db.ExecContext(ctx, `UPDATE users SET last_login_at = NOW(6) WHERE id = ?`, userID)
	}
	_, _ = a.db.ExecContext(ctx, `INSERT INTO identities (user_id,provider,issuer,subject,last_login_at) VALUES (?,'auth0',?,?,NOW(6)) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),last_login_at=NOW(6)`, userID, identity.Issuer, identity.Subject)

	if userStatus == "pending" && a.options.AutoProvision {
		newCredits, err := a.activatePendingOpenBeta(ctx, userID)
		if err != nil {
			return Account{}, err
		}
		userStatus = "active"
		credits = newCredits
	}
	if userStatus != "active" || tenantStatus != "ready" {
		return Account{}, ErrAccountNotActive
	}

	return Account{
		UserID:             userID,
		TenantID:           tenantID,
		Status:             userStatus,
		IsAdmin:            isAdmin,
		Plan:               plan,
		Credits:            credits,
		LunaToolCredits:    lunaToolCredits,
		BrowserToolCredits: browserToolCredits,
		BrowserEnabled:     browserEnabled,
		PreviewSlots:       previewSlots,
	}, nil
}

func (a *MySQLAuthorizer) AuthorizeTenant(ctx context.Context, tenantID string) (Account, error) {
	if a == nil || a.db == nil || !tenant.ValidID(strings.TrimSpace(tenantID)) {
		return Account{}, ErrAccountNotActive
	}
	var account Account
	var tenantStatus string
	err := a.db.QueryRowContext(ctx, `
SELECT
    u.id,
    t.id,
    u.status,
    u.is_admin,
    t.status,
    COALESCE(p.code, ''),
    COALESCE(cb.balance, 0),
    COALESCE(p.luna_tool_credits, 1),
    COALESCE(p.browser_tool_credits, 2),
    COALESCE(p.browser_enabled, TRUE),
    COALESCE(p.preview_slots, 1)
FROM tenants t
JOIN users u ON u.id=t.user_id
LEFT JOIN plans p ON p.id=t.plan_id
LEFT JOIN credit_balances cb ON cb.user_id=u.id
WHERE t.id=?
LIMIT 1`, tenantID).Scan(
		&account.UserID,
		&account.TenantID,
		&account.Status,
		&account.IsAdmin,
		&tenantStatus,
		&account.Plan,
		&account.Credits,
		&account.LunaToolCredits,
		&account.BrowserToolCredits,
		&account.BrowserEnabled,
		&account.PreviewSlots,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Account{}, ErrAccountNotActive
	}
	if err != nil {
		return Account{}, fmt.Errorf("query Luna tenant account: %w", err)
	}
	if account.Status != "active" || tenantStatus != "ready" {
		return Account{}, ErrAccountNotActive
	}
	return account, nil
}

func (a *MySQLAuthorizer) authorizeUserID(ctx context.Context, userID uint64) (Account, error) {
	var account Account
	var tenantStatus string
	err := a.db.QueryRowContext(ctx, `
SELECT
    u.id,
    t.id,
    u.status,
    u.is_admin,
    t.status,
    COALESCE(p.code, ''),
    COALESCE(cb.balance, 0),
    COALESCE(p.luna_tool_credits, 1),
    COALESCE(p.browser_tool_credits, 2),
    COALESCE(p.browser_enabled, TRUE),
    COALESCE(p.preview_slots, 1)
FROM users u
JOIN tenants t ON t.user_id=u.id
LEFT JOIN plans p ON p.id=t.plan_id
LEFT JOIN credit_balances cb ON cb.user_id=u.id
WHERE u.id=?
LIMIT 1`, userID).Scan(
		&account.UserID,
		&account.TenantID,
		&account.Status,
		&account.IsAdmin,
		&tenantStatus,
		&account.Plan,
		&account.Credits,
		&account.LunaToolCredits,
		&account.BrowserToolCredits,
		&account.BrowserEnabled,
		&account.PreviewSlots,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Account{}, ErrAccountNotActive
	}
	if err != nil {
		return Account{}, fmt.Errorf("query Luna account: %w", err)
	}
	if account.Status != "active" || tenantStatus != "ready" {
		return Account{}, ErrAccountNotActive
	}
	_, _ = a.db.ExecContext(ctx, `UPDATE users SET last_login_at=NOW(6) WHERE id=?`, userID)
	return account, nil
}

func (a *MySQLAuthorizer) AuthorizeUser(ctx context.Context, userID uint64) (Account, error) {
	if a == nil || a.db == nil || userID == 0 {
		return Account{}, ErrAccountNotActive
	}
	var account Account
	err := a.db.QueryRowContext(ctx, `
SELECT
    u.id,
    u.status,
    u.is_admin,
    COALESCE(cb.balance, 0)
FROM users u
LEFT JOIN credit_balances cb ON cb.user_id=u.id
WHERE u.id=?
LIMIT 1`, userID).Scan(
		&account.UserID,
		&account.Status,
		&account.IsAdmin,
		&account.Credits,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Account{}, ErrAccountNotActive
	}
	if err != nil {
		return Account{}, fmt.Errorf("query principal account: %w", err)
	}
	if account.Status != "active" {
		return Account{}, ErrAccountNotActive
	}
	account.Plan = "principal"
	_, _ = a.db.ExecContext(ctx, `UPDATE users SET last_login_at=NOW(6) WHERE id=?`, userID)
	return account, nil
}

func (a *MySQLAuthorizer) activatePendingOpenBeta(ctx context.Context, userID uint64) (int64, error) {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var status string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM users WHERE id=? FOR UPDATE`, userID).Scan(&status); err != nil {
		return 0, err
	}
	if status == "suspended" || status == "deleted" {
		return 0, ErrAccountNotActive
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO credit_balances (user_id,balance) VALUES (?,0) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id)`, userID); err != nil {
		return 0, err
	}
	if a.options.SignupCredits > 0 {
		result, err := tx.ExecContext(ctx, `INSERT INTO credit_ledger (user_id,amount,event_type,description) SELECT ?,?,'signup_bonus','Open beta signup credits' WHERE NOT EXISTS (SELECT 1 FROM credit_ledger WHERE user_id=? AND event_type='signup_bonus')`, userID, a.options.SignupCredits, userID)
		if err != nil {
			return 0, err
		}
		if rows, _ := result.RowsAffected(); rows == 1 {
			if _, err := tx.ExecContext(ctx, `UPDATE credit_balances SET balance=balance+? WHERE user_id=?`, a.options.SignupCredits, userID); err != nil {
				return 0, err
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE users SET status='active',last_login_at=NOW(6) WHERE id=?`, userID); err != nil {
		return 0, err
	}
	var balance int64
	if err := tx.QueryRowContext(ctx, `SELECT balance FROM credit_balances WHERE user_id=?`, userID).Scan(&balance); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return balance, nil
}

func (a *MySQLAuthorizer) autoProvisionAccount(ctx context.Context, identity auth.Identity, tenantID string) (Account, error) {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return Account{}, err
	}
	defer tx.Rollback()

	var planID uint64
	var planCode string
	var lunaCredits, browserCredits int64
	var browserEnabled bool
	var previewSlots int
	if err := tx.QueryRowContext(ctx, `SELECT id,code,luna_tool_credits,browser_tool_credits,browser_enabled,preview_slots FROM plans WHERE code='free' AND active=TRUE LIMIT 1 FOR UPDATE`).Scan(&planID, &planCode, &lunaCredits, &browserCredits, &browserEnabled, &previewSlots); err != nil {
		return Account{}, fmt.Errorf("load open-beta plan: %w", err)
	}

	var userID uint64
	var userStatus string
	err = tx.QueryRowContext(ctx, `SELECT id,status FROM users WHERE issuer=? AND subject=? LIMIT 1 FOR UPDATE`, identity.Issuer, identity.Subject).Scan(&userID, &userStatus)
	if errors.Is(err, sql.ErrNoRows) {
		if a.options.MaxUsers > 0 {
			var userCount int64
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE status <> 'deleted'`).Scan(&userCount); err != nil {
				return Account{}, err
			}
			if userCount >= a.options.MaxUsers {
				return Account{}, fmt.Errorf("%w: open beta is currently full", ErrAccountNotActive)
			}
		}
		result, err := tx.ExecContext(ctx, `INSERT INTO users (issuer,subject,status,last_login_at) VALUES (?,?,'active',NOW(6))`, identity.Issuer, identity.Subject)
		if err != nil {
			return Account{}, fmt.Errorf("create open-beta user: %w", err)
		}
		id, err := result.LastInsertId()
		if err != nil {
			return Account{}, err
		}
		userID = uint64(id)
		userStatus = "active"
	} else if err != nil {
		return Account{}, err
	} else {
		if userStatus == "suspended" || userStatus == "deleted" {
			return Account{}, ErrAccountNotActive
		}
		if _, err := tx.ExecContext(ctx, `UPDATE users SET status='active',last_login_at=NOW(6) WHERE id=?`, userID); err != nil {
			return Account{}, err
		}
		userStatus = "active"
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO identities (user_id,provider,issuer,subject,last_login_at) VALUES (?,'auth0',?,?,NOW(6)) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),last_login_at=NOW(6)`, userID, identity.Issuer, identity.Subject); err != nil {
		return Account{}, fmt.Errorf("link open-beta identity: %w", err)
	}

	storagePath := strings.TrimRight(a.options.StorageRoot, "/") + "/tenants/" + tenantID + "/workspace"
	if _, err := tx.ExecContext(ctx, `INSERT INTO tenants (id,user_id,plan_id,status,storage_path,storage_pool,last_active_at) VALUES (?,?,?,'ready',?,?,NOW(6)) ON DUPLICATE KEY UPDATE plan_id=VALUES(plan_id),status='ready'`, tenantID, userID, planID, storagePath, a.options.DefaultStoragePool); err != nil {
		return Account{}, fmt.Errorf("create open-beta tenant: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO credit_balances (user_id,balance) VALUES (?,0) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id)`, userID); err != nil {
		return Account{}, err
	}
	if a.options.SignupCredits > 0 {
		result, err := tx.ExecContext(ctx, `INSERT INTO credit_ledger (user_id,amount,event_type,description) SELECT ?,?,'signup_bonus','Open beta signup credits' WHERE NOT EXISTS (SELECT 1 FROM credit_ledger WHERE user_id=? AND event_type='signup_bonus')`, userID, a.options.SignupCredits, userID)
		if err != nil {
			return Account{}, err
		}
		if rows, _ := result.RowsAffected(); rows == 1 {
			if _, err := tx.ExecContext(ctx, `UPDATE credit_balances SET balance=balance+? WHERE user_id=?`, a.options.SignupCredits, userID); err != nil {
				return Account{}, err
			}
		}
	}
	var balance int64
	if err := tx.QueryRowContext(ctx, `SELECT balance FROM credit_balances WHERE user_id=?`, userID).Scan(&balance); err != nil {
		return Account{}, err
	}
	if err := tx.Commit(); err != nil {
		return Account{}, err
	}
	return Account{UserID: userID, TenantID: tenantID, Status: userStatus, Plan: planCode, Credits: balance, LunaToolCredits: lunaCredits, BrowserToolCredits: browserCredits, BrowserEnabled: browserEnabled, PreviewSlots: previewSlots}, nil
}

func (a *MySQLAuthorizer) Consume(ctx context.Context, account Account, usage Usage) error {
	if a == nil || a.db == nil {
		return errors.New("control plane database is not configured")
	}
	if account.UserID == 0 || strings.TrimSpace(account.TenantID) == "" {
		return ErrAccountNotActive
	}
	if strings.TrimSpace(usage.ResourceType) == "" || strings.TrimSpace(usage.Unit) == "" || usage.Quantity <= 0 || usage.Credits < 0 {
		return errors.New("invalid usage record")
	}

	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if usage.Credits > 0 {
		result, err := tx.ExecContext(ctx, `
UPDATE credit_balances
SET balance = balance - ?
WHERE user_id = ? AND balance >= ?`, usage.Credits, account.UserID, usage.Credits)
		if err != nil {
			return fmt.Errorf("debit credit balance: %w", err)
		}
		rows, err := result.RowsAffected()
		if err != nil {
			return fmt.Errorf("debit credit balance: %w", err)
		}
		if rows != 1 {
			return ErrInsufficientCredits
		}
		if _, err := tx.ExecContext(ctx, `
INSERT INTO credit_ledger (user_id,amount,event_type,reference_type,reference_id,description)
VALUES (?, ?, ?, 'tenant', ?, ?)`,
			account.UserID,
			-usage.Credits,
			usage.ResourceType,
			account.TenantID,
			fmt.Sprintf("%s %.3f %s", usage.ResourceType, usage.Quantity, usage.Unit),
		); err != nil {
			return fmt.Errorf("write credit ledger: %w", err)
		}
	}

	if _, err := tx.ExecContext(ctx, `
INSERT INTO usage_records (user_id,tenant_id,resource_type,quantity,unit,credits_charged,started_at,ended_at)
VALUES (?, ?, ?, ?, ?, ?, NOW(6), NOW(6))`,
		account.UserID,
		account.TenantID,
		usage.ResourceType,
		usage.Quantity,
		usage.Unit,
		usage.Credits,
	); err != nil {
		return fmt.Errorf("write usage record: %w", err)
	}

	switch usage.ResourceType {
	case "luna_tool_call":
		if _, err := tx.ExecContext(ctx, `UPDATE tenants SET last_active_at=NOW(6), last_luna_active_at=NOW(6) WHERE id=?`, account.TenantID); err != nil {
			return fmt.Errorf("touch Luna activity: %w", err)
		}
	case "browser_tool_call":
		if _, err := tx.ExecContext(ctx, `UPDATE tenants SET last_active_at=NOW(6), last_browser_active_at=NOW(6) WHERE id=?`, account.TenantID); err != nil {
			return fmt.Errorf("touch browser activity: %w", err)
		}
	default:
		if _, err := tx.ExecContext(ctx, `UPDATE tenants SET last_active_at=NOW(6) WHERE id=?`, account.TenantID); err != nil {
			return fmt.Errorf("touch tenant activity: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit usage: %w", err)
	}
	return nil
}

func (a *MySQLAuthorizer) UpsertWorkerHeartbeat(ctx context.Context, heartbeat WorkerHeartbeat) error {
	if a == nil || a.db == nil {
		return errors.New("control plane database is not configured")
	}
	if strings.TrimSpace(heartbeat.ID) == "" || strings.TrimSpace(heartbeat.AgentURL) == "" || strings.TrimSpace(heartbeat.StoragePool) == "" {
		return errors.New("worker id, agent url and storage pool are required")
	}
	_, err := a.db.ExecContext(ctx, `
INSERT INTO worker_hosts (
    id,agent_url,status,storage_pool,cpu_cores,memory_total_bytes,memory_used_bytes,
    storage_total_bytes,storage_used_bytes,running_luna,running_browser,version,last_heartbeat_at
) VALUES (?,?,'online',?,?,?,?,?,?,?,?,?,NOW(6))
ON DUPLICATE KEY UPDATE
    agent_url=VALUES(agent_url),
    status=IF(worker_hosts.status='draining','draining','online'),
    storage_pool=VALUES(storage_pool),
    cpu_cores=VALUES(cpu_cores),
    memory_total_bytes=VALUES(memory_total_bytes),
    memory_used_bytes=VALUES(memory_used_bytes),
    storage_total_bytes=VALUES(storage_total_bytes),
    storage_used_bytes=VALUES(storage_used_bytes),
    running_luna=VALUES(running_luna),
    running_browser=VALUES(running_browser),
    version=VALUES(version),
    last_heartbeat_at=NOW(6)`,
		heartbeat.ID,
		heartbeat.AgentURL,
		heartbeat.StoragePool,
		heartbeat.CPUCores,
		heartbeat.MemoryTotalBytes,
		heartbeat.MemoryUsedBytes,
		heartbeat.StorageTotalBytes,
		heartbeat.StorageUsedBytes,
		heartbeat.RunningLuna,
		heartbeat.RunningBrowser,
		heartbeat.Version,
	)
	if err != nil {
		return fmt.Errorf("upsert worker heartbeat: %w", err)
	}
	return nil
}

func (a *MySQLAuthorizer) AssignWorker(ctx context.Context, tenantID string, heartbeatTTL time.Duration) (WorkerHost, error) {
	if a == nil || a.db == nil {
		return WorkerHost{}, errors.New("control plane database is not configured")
	}
	if strings.TrimSpace(tenantID) == "" {
		return WorkerHost{}, ErrNoWorkerAvailable
	}
	if heartbeatTTL <= 0 {
		heartbeatTTL = 30 * time.Second
	}
	cutoff := time.Now().UTC().Add(-heartbeatTTL)

	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return WorkerHost{}, err
	}
	defer tx.Rollback()

	var storagePool, currentHost string
	if err := tx.QueryRowContext(ctx, `SELECT storage_pool,COALESCE(current_host,'') FROM tenants WHERE id=? AND status='ready' FOR UPDATE`, tenantID).Scan(&storagePool, &currentHost); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return WorkerHost{}, ErrNoWorkerAvailable
		}
		return WorkerHost{}, fmt.Errorf("lock tenant placement: %w", err)
	}

	if currentHost != "" {
		worker, err := queryWorkerTx(ctx, tx, `
SELECT id,agent_url,status,storage_pool,cpu_cores,memory_total_bytes,memory_used_bytes,
       storage_total_bytes,storage_used_bytes,running_luna,running_browser,COALESCE(version,''),last_heartbeat_at
FROM worker_hosts
WHERE id=? AND status IN ('online','draining') AND storage_pool=? AND last_heartbeat_at>=?
LIMIT 1`, currentHost, storagePool, cutoff)
		if err == nil {
			if err := tx.Commit(); err != nil {
				return WorkerHost{}, err
			}
			return worker, nil
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return WorkerHost{}, err
		}
	}

	worker, err := queryWorkerTx(ctx, tx, `
SELECT id,agent_url,status,storage_pool,cpu_cores,memory_total_bytes,memory_used_bytes,
       storage_total_bytes,storage_used_bytes,running_luna,running_browser,COALESCE(version,''),last_heartbeat_at
FROM worker_hosts
WHERE status='online' AND storage_pool=? AND last_heartbeat_at>=?
ORDER BY running_luna ASC,
         CASE WHEN memory_total_bytes=0 THEN 1 ELSE memory_used_bytes/memory_total_bytes END ASC,
         id ASC
LIMIT 1
FOR UPDATE`, storagePool, cutoff)
	if errors.Is(err, sql.ErrNoRows) {
		return WorkerHost{}, ErrNoWorkerAvailable
	}
	if err != nil {
		return WorkerHost{}, fmt.Errorf("select worker: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE tenants SET current_host=? WHERE id=?`, worker.ID, tenantID); err != nil {
		return WorkerHost{}, fmt.Errorf("assign worker: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return WorkerHost{}, err
	}
	return worker, nil
}

func (a *MySQLAuthorizer) WorkerForTenant(ctx context.Context, tenantID string, heartbeatTTL time.Duration) (WorkerHost, error) {
	if heartbeatTTL <= 0 {
		heartbeatTTL = 30 * time.Second
	}
	cutoff := time.Now().UTC().Add(-heartbeatTTL)
	worker, err := queryWorkerDB(ctx, a.db, `
SELECT w.id,w.agent_url,w.status,w.storage_pool,w.cpu_cores,w.memory_total_bytes,w.memory_used_bytes,
       w.storage_total_bytes,w.storage_used_bytes,w.running_luna,w.running_browser,COALESCE(w.version,''),w.last_heartbeat_at
FROM tenants t
JOIN worker_hosts w ON w.id=t.current_host
WHERE t.id=? AND w.storage_pool=t.storage_pool AND w.last_heartbeat_at>=?
LIMIT 1`, tenantID, cutoff)
	if errors.Is(err, sql.ErrNoRows) {
		return WorkerHost{}, ErrNoWorkerAvailable
	}
	return worker, err
}

func (a *MySQLAuthorizer) ListWorkers(ctx context.Context) ([]WorkerHost, error) {
	rows, err := a.db.QueryContext(ctx, `
SELECT id,agent_url,status,storage_pool,cpu_cores,memory_total_bytes,memory_used_bytes,
       storage_total_bytes,storage_used_bytes,running_luna,running_browser,COALESCE(version,''),last_heartbeat_at
FROM worker_hosts
ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list workers: %w", err)
	}
	defer rows.Close()
	var workers []WorkerHost
	for rows.Next() {
		var worker WorkerHost
		if err := rows.Scan(
			&worker.ID,
			&worker.AgentURL,
			&worker.Status,
			&worker.StoragePool,
			&worker.CPUCores,
			&worker.MemoryTotalBytes,
			&worker.MemoryUsedBytes,
			&worker.StorageTotalBytes,
			&worker.StorageUsedBytes,
			&worker.RunningLuna,
			&worker.RunningBrowser,
			&worker.Version,
			&worker.LastHeartbeatAt,
		); err != nil {
			return nil, err
		}
		workers = append(workers, worker)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return workers, nil
}

func queryWorkerTx(ctx context.Context, tx *sql.Tx, query string, args ...any) (WorkerHost, error) {
	var worker WorkerHost
	err := tx.QueryRowContext(ctx, query, args...).Scan(
		&worker.ID,
		&worker.AgentURL,
		&worker.Status,
		&worker.StoragePool,
		&worker.CPUCores,
		&worker.MemoryTotalBytes,
		&worker.MemoryUsedBytes,
		&worker.StorageTotalBytes,
		&worker.StorageUsedBytes,
		&worker.RunningLuna,
		&worker.RunningBrowser,
		&worker.Version,
		&worker.LastHeartbeatAt,
	)
	return worker, err
}

func queryWorkerDB(ctx context.Context, db *sql.DB, query string, args ...any) (WorkerHost, error) {
	var worker WorkerHost
	err := db.QueryRowContext(ctx, query, args...).Scan(
		&worker.ID,
		&worker.AgentURL,
		&worker.Status,
		&worker.StoragePool,
		&worker.CPUCores,
		&worker.MemoryTotalBytes,
		&worker.MemoryUsedBytes,
		&worker.StorageTotalBytes,
		&worker.StorageUsedBytes,
		&worker.RunningLuna,
		&worker.RunningBrowser,
		&worker.Version,
		&worker.LastHeartbeatAt,
	)
	return worker, err
}

func (a *MySQLAuthorizer) ShouldStopLuna(ctx context.Context, tenantID string, cutoff time.Time) (bool, error) {
	if a == nil || a.db == nil {
		return false, errors.New("control plane database is not configured")
	}
	if strings.TrimSpace(tenantID) == "" {
		return false, nil
	}
	var lastActivity time.Time
	var activePreviews int
	err := a.db.QueryRowContext(ctx, `
SELECT COALESCE(t.last_luna_active_at, t.last_active_at, t.created_at),
       EXISTS(SELECT 1 FROM preview_routes pr WHERE pr.tenant_id=t.id AND pr.status='active')
FROM tenants t
WHERE t.id=? AND t.status='ready'`, tenantID).Scan(&lastActivity, &activePreviews)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("query Luna idle activity: %w", err)
	}
	if activePreviews != 0 {
		return false, nil
	}
	return lastActivity.Before(cutoff), nil
}
